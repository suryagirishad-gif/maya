import { For, Show, createMemo, createSignal } from "solid-js";

import type { CampaignItem, ScheduledJob } from "../types";
import { usePlatform } from "../context/platform";
import { formatRelativeTime, isTauriRuntime } from "../utils";

import Button from "../components/button";
import {
  BookOpen,
  Brain,
  Calendar,
  Clock,
  FolderOpen,
  Heart,
  MessageSquare,
  Plus,
  Play,
  PlugZap,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  TrendingUp,
  Trophy,
  X,
} from "lucide-solid";

export type ScheduledTasksViewProps = {
  jobs: ScheduledJob[];
  source: "local" | "remote";
  sourceReady: boolean;
  status: string | null;
  busy: boolean;
  lastUpdatedAt: number | null;
  refreshJobs: (options?: { force?: boolean }) => void;
  deleteJob: (name: string) => Promise<void> | void;
  isWindows: boolean;
  activeWorkspaceRoot: string;
  createSessionAndOpen: () => void;
  setPrompt: (value: string) => void;
  newTaskDisabled: boolean;
  schedulerInstalled: boolean;
  canEditPlugins: boolean;
  addPlugin: (pluginNameOverride?: string) => void;
  reloadWorkspaceEngine: () => Promise<void>;
  reloadBusy: boolean;
  canReloadWorkspace: boolean;
  campaigns: CampaignItem[];
  campaignsStatus: string | null;
  campaignsBusy: boolean;
  campaignsUpdatedAt: number | null;
  refreshCampaigns: (options?: { force?: boolean }) => void;
  upsertCampaign: (input: {
    id?: string;
    name: string;
    product: string;
    offer: string;
    goal: string;
    budget: number;
    audience?: string;
    locations?: string[];
    channels?: string[];
    status?: "draft" | "active" | "paused" | "completed" | "failed";
    simulationSummary?: string;
    guardrails?: {
      maxBudget: number;
      maxDailySpend?: number;
      targetCpl?: number;
      minRoiPct?: number;
    };
  }) => Promise<void> | void;
  deleteCampaign: (campaignId: string) => Promise<void> | void;
  simulateCampaign: (campaignId: string) => Promise<{
    ok: boolean;
    campaignId: string;
    simulatedAt: number;
    simulation: {
      summary: string;
      confidence?: number;
      audience?: string;
      locations: string[];
      channels: string[];
      metrics?: { spend?: number; leads?: number; revenue?: number; roiPct?: number };
      raw?: unknown;
    };
    campaign: CampaignItem;
  }> | void;
  runCampaign: (campaignId: string) => Promise<{ sessionId: string; status: string }> | void;
  runCampaignChannels: (
    campaignId: string,
    options?: { channels?: string[]; maxRetries?: number },
  ) => Promise<{
    ok: boolean;
    campaignId: string;
    status: string;
    channelRuns: Array<{ channel: string; status: string; attempts: number; maxRetries: number; error?: string }>;
    failureCount: number;
  }> | void;
  learnRelaunchCampaign: (
    campaignId: string,
    options?: { adjustChannels?: string[]; adjustAudience?: string },
  ) => Promise<{
    ok: boolean;
    campaignId: string;
    status: string;
    simulatedAt: number | null;
    ranAt: number;
    sessionId: string;
    channelRuns: unknown[];
    channelFailureCount: number;
  }> | void;
  submitCampaignFeedback: (
    campaignId: string,
    payload: {
      outcome: "success" | "failed" | "mixed";
      notes?: string;
      metrics?: { spend?: number; leads?: number; revenue?: number; roiPct?: number };
    },
  ) => Promise<unknown> | void;
  exportCampaignWorkflow: (campaignId: string) => Promise<{
    ok: boolean;
    engine: "n8n";
    campaignId: string;
    generatedAt: number;
    workflow: Record<string, unknown>;
  }> | void;
  runCampaignWorkflowMcp: (
    campaignId: string,
    options?: { maxRetries?: number; dryRun?: boolean },
  ) => Promise<{
    ok: boolean;
    campaignId: string;
    runId: string;
    sessionId: string;
    startedAt: number;
    maxRetries: number;
    dryRun: boolean;
    engine: "n8n";
    mode: "mcp-self-heal";
    status: "running";
    syncStatus: "running" | "passed" | "failed";
    summary: string | null;
    workflowId: string | null;
    errors: string[];
    fixesApplied: string[];
    timeline: Array<{ step: string; at: number; status: string; detail?: string }>;
    fixClassification: string | null;
  }> | void;
  getAgentLabReport24h: () => Promise<{
    periodHours: number;
    generatedAt: number;
    summary: {
      totalCampaigns: number;
      activeCount: number;
      pausedCount: number;
      failedCount: number;
      runsInWindow: number;
      totalSpend: number;
      totalLeads: number;
      conversionsSuccess: number;
      conversionsFailed: number;
      conversionsMixed: number;
      recommendations: string[];
    };
  }>;
  getAgentLabStats: () => Promise<{
    campaignCount: number;
    runsLast24h: number;
    latestLastRunAt: number | null;
    updatedAt: number;
  }>;
};

const toRelative = (value?: string | null) => {
  if (!value) return "Never";
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return "Never";
  return formatRelativeTime(parsed);
};

const pad2 = (value: number) => String(value).padStart(2, "0");

const parseCronNumbers = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return [] as number[];
  const parts = trimmed.split(",");
  const values = new Set<number>();
  for (const part of parts) {
    const segment = part.trim();
    if (!segment) continue;
    if (segment.includes("-")) {
      const [startRaw, endRaw] = segment.split("-");
      const start = Number.parseInt(startRaw ?? "", 10);
      const end = Number.parseInt(endRaw ?? "", 10);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i += 1) values.add(i);
      continue;
    }
    const num = Number.parseInt(segment, 10);
    if (!Number.isFinite(num)) continue;
    values.add(num);
  }
  return Array.from(values).sort((a, b) => a - b);
};

const humanizeCron = (cron: string) => {
  const parts = cron.trim().split(/\s+/);
  if (parts.length < 5) return "Custom schedule";
  const [minuteRaw, hourRaw, dom, mon, dowRaw] = parts;
  if (!minuteRaw || !hourRaw || !dom || !mon || !dowRaw) return "Custom schedule";

  // Every N hours
  if (minuteRaw === "0" && hourRaw.startsWith("*/") && dom === "*" && mon === "*" && dowRaw === "*") {
    const interval = Number.parseInt(hourRaw.slice(2), 10);
    if (Number.isFinite(interval) && interval > 0) {
      return interval === 1 ? "Every hour" : `Every ${interval} hours`;
    }
  }

  // Daily / weekly at a fixed time
  const hour = Number.parseInt(hourRaw, 10);
  const minute = Number.parseInt(minuteRaw, 10);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "Custom schedule";
  if (dom !== "*" || mon !== "*") return "Custom schedule";

  const timeLabel = `${pad2(hour)}:${pad2(minute)}`;

  if (dowRaw === "*") {
    return `Every day at ${timeLabel}`;
  }

  const days = parseCronNumbers(dowRaw);
  const normalized = new Set(days.map((d) => (d === 7 ? 0 : d)));
  const allDays = [0, 1, 2, 3, 4, 5, 6];
  const weekdayDays = [1, 2, 3, 4, 5];
  const weekendDays = [0, 6];

  const includesAll = allDays.every((d) => normalized.has(d));
  if (includesAll) return `Every day at ${timeLabel}`;

  const includesWeekdays = weekdayDays.every((d) => normalized.has(d)) && !weekendDays.some((d) => normalized.has(d));
  if (includesWeekdays) return `Weekdays at ${timeLabel}`;

  const includesWeekends = weekendDays.every((d) => normalized.has(d)) && !weekdayDays.some((d) => normalized.has(d));
  if (includesWeekends) return `Weekends at ${timeLabel}`;

  const labels: Record<number, string> = {
    0: "Sun",
    1: "Mon",
    2: "Tue",
    3: "Wed",
    4: "Thu",
    5: "Fri",
    6: "Sat",
  };
  const list = Array.from(normalized)
    .filter((d) => d >= 0 && d <= 6)
    .sort((a, b) => a - b)
    .map((d) => labels[d] ?? String(d))
    .join(", ");
  if (!list) return `At ${timeLabel}`;
  return `${list} at ${timeLabel}`;
};

const taskSummary = (job: ScheduledJob) => {
  const run = job.run;
  if (run?.command) {
    const args = run.arguments ? ` ${run.arguments}` : "";
    return { label: "Command", value: `${run.command}${args}`, mono: true };
  }
  const prompt = run?.prompt ?? job.prompt;
  if (prompt) {
    return { label: "Prompt", value: prompt, mono: false };
  }
  return { label: "Task", value: "No prompt or command found.", mono: false };
};

const statusLabel = (status?: string | null) => {
  if (!status) return "Not run yet";
  if (status === "running") return "Running";
  if (status === "success") return "Success";
  if (status === "failed") return "Failed";
  return status;
};

const statusTone = (status?: string | null) => {
  if (status === "success") return "border-emerald-7/60 bg-emerald-3/60 text-emerald-11";
  if (status === "failed") return "border-red-7/60 bg-red-3/60 text-red-11";
  if (status === "running") return "border-amber-7/60 bg-amber-3/60 text-amber-11";
  return "border-gray-6 bg-gray-2 text-gray-9";
};

const statusIconTone = (status?: string | null) => {
  if (status === "success") return "border-emerald-6 text-emerald-10";
  if (status === "failed") return "border-red-6 text-red-10";
  if (status === "running") return "border-amber-6 text-amber-10";
  return "border-gray-300 text-gray-600";
};

const campaignStatusTone = (status?: string | null) => {
  if (status === "active") return "border-emerald-7/60 bg-emerald-3/60 text-emerald-11";
  if (status === "paused") return "border-amber-7/60 bg-amber-3/60 text-amber-11";
  if (status === "failed") return "border-red-7/60 bg-red-3/60 text-red-11";
  if (status === "completed") return "border-blue-7/60 bg-blue-3/60 text-blue-11";
  return "border-gray-6 bg-gray-2 text-gray-9";
};

type CampaignFeedbackDraft = {
  spend: string;
  leads: string;
  revenue: string;
  roiPct: string;
  notes: string;
};

const automationTemplates = [
  {
    icon: Calendar,
    name: "Daily planning brief",
    description: "Build a focused plan from your tasks and calendar.",
    prompt: "Review my pending tasks and calendar, then draft a practical plan for today with top priorities and one follow-up reminder.",
    tone: "text-blue-9",
    scheduleMode: "daily" as const,
    scheduleTime: "08:30",
    scheduleDays: ["mo", "tu", "we", "th", "fr"],
  },
  {
    icon: BookOpen,
    name: "Inbox zero helper",
    description: "Summarize unread messages and draft short replies.",
    prompt: "Summarize unread inbox messages, suggest priority order, and draft concise reply options for the top conversations.",
    tone: "text-teal-9",
    scheduleMode: "daily" as const,
    scheduleTime: "17:30",
    scheduleDays: ["mo", "tu", "we", "th", "fr"],
  },
  {
    icon: MessageSquare,
    name: "Meeting prep notes",
    description: "Generate prep bullets for tomorrow's meetings.",
    prompt: "Prepare meeting briefs for tomorrow with context, talking points, and questions to unblock decisions.",
    tone: "text-indigo-9",
    scheduleMode: "daily" as const,
    scheduleTime: "18:00",
    scheduleDays: ["mo", "tu", "we", "th", "fr"],
  },
  {
    icon: TrendingUp,
    name: "Weekly wins recap",
    description: "Create a Friday recap of wins, blockers, and next steps.",
    prompt: "Summarize the week into wins, blockers, and clear next steps I can share with the team.",
    tone: "text-emerald-9",
    scheduleMode: "daily" as const,
    scheduleTime: "16:00",
    scheduleDays: ["fr"],
  },
  {
    icon: Trophy,
    name: "Learning digest",
    description: "Turn saved links and notes into a weekly digest.",
    prompt: "Collect my saved links and notes, then draft a weekly learning digest with key ideas and follow-up actions.",
    tone: "text-amber-9",
    scheduleMode: "daily" as const,
    scheduleTime: "10:00",
    scheduleDays: ["su"],
  },
  {
    icon: Brain,
    name: "Habit check-in",
    description: "Run a quick accountability check through the day.",
    prompt: "Ask me for a quick progress check-in, capture blockers, and suggest one concrete next action.",
    tone: "text-pink-9",
    scheduleMode: "interval" as const,
    intervalHours: 6,
  },
  {
    icon: Heart,
    name: "Wellness reminder",
    description: "Check in on personal wellness and self-care routines.",
    prompt: "Remind me to take breaks, hydrate, and check in on my wellness goals. Suggest one small action I can take right now.",
    tone: "text-rose-9",
    scheduleMode: "daily" as const,
    scheduleTime: "14:00",
    scheduleDays: ["mo", "tu", "we", "th", "fr"],
  },
  {
    icon: Sparkles,
    name: "Soul reflection",
    description: "Daily moment for reflection and gratitude practice.",
    prompt: "Help me reflect on today's experiences, identify moments of gratitude, and set a positive intention for tomorrow.",
    tone: "text-purple-9",
    scheduleMode: "daily" as const,
    scheduleTime: "20:00",
    scheduleDays: ["mo", "tu", "we", "th", "fr", "sa", "su"],
  },
];

const dayOptions = [
  { id: "mo", label: "Mo", cron: "1" },
  { id: "tu", label: "Tu", cron: "2" },
  { id: "we", label: "We", cron: "3" },
  { id: "th", label: "Th", cron: "4" },
  { id: "fr", label: "Fr", cron: "5" },
  { id: "sa", label: "Sa", cron: "6" },
  { id: "su", label: "Su", cron: "0" },
];

const normalizeSentence = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/[.!?]$/.test(trimmed)) return trimmed;
  return `${trimmed}.`;
};

const buildCronFromDaily = (timeValue: string, days: string[]) => {
  const [hour, minute] = timeValue.split(":");
  if (!hour || !minute) return "";
  const hourValue = Number.parseInt(hour, 10);
  const minuteValue = Number.parseInt(minute, 10);
  if (!Number.isFinite(hourValue) || !Number.isFinite(minuteValue)) return "";
  if (!days.length) return "";
  if (days.length === dayOptions.length) {
    return `${minuteValue} ${hourValue} * * *`;
  }
  const daySpec = dayOptions
    .filter((day) => days.includes(day.id))
    .map((day) => day.cron)
    .join(",");
  if (!daySpec) return "";
  return `${minuteValue} ${hourValue} * * ${daySpec}`;
};

const buildCronFromInterval = (hours: number) => {
  if (!Number.isFinite(hours) || hours <= 0) return "";
  const interval = Math.max(1, Math.round(hours));
  return `0 */${interval} * * *`;
};

const buildAutomationPrompt = (options: {
  name: string;
  prompt: string;
  schedule: string;
  workdir: string;
}) => {
  const name = options.name.trim();
  const schedule = options.schedule.trim();
  const prompt = normalizeSentence(options.prompt);
  if (!schedule || !prompt) return "";
  const workdir = options.workdir.trim();
  const nameSegment = name ? ` named "${name}"` : "";
  const workdirSegment = workdir ? ` Run from ${workdir}.` : "";
  return `Schedule a job${nameSegment} with cron "${schedule}" to ${prompt}${workdirSegment}`.trim();
};

const AutomationCard = (props: {
  icon: any;
  description: string;
  tone?: string;
  onClick?: () => void;
  disabled?: boolean;
}) => {
  const Icon = props.icon;
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      class={`group w-full rounded-2xl border bg-white dark:bg-black p-5 text-left transition-shadow hover:shadow-md ${
        props.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
      } border-gray-200 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700`}
    >
      <div class={`mb-4 flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black`}>
        <Icon size={18} class={props.tone ?? "text-gray-600 dark:text-gray-400"} />
      </div>
      <p class="text-[13px] text-gray-600 dark:text-gray-300 leading-relaxed group-hover:text-black dark:group-hover:text-white">{props.description}</p>
    </button>
  );
};

const AutomationJobCard = (props: {
  job: ScheduledJob;
  supported: boolean;
  busy: boolean;
  onDelete: () => void;
  onRun: () => void;
}) => {
  const summary = () => taskSummary(props.job);
  const status = () => props.job.lastRunStatus;
  const scheduleLabel = () => humanizeCron(props.job.schedule);
  return (
    <div class="flex flex-col gap-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-5 shadow-sm">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex min-w-0 items-start gap-3">
          <div
            class={`flex h-8 w-8 items-center justify-center rounded-lg border bg-white dark:bg-black ${statusIconTone(
              status()
            )}`}
          >
            <Calendar size={18} class="text-gray-600 dark:text-gray-400" />
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="text-sm font-semibold text-black dark:text-white truncate">{props.job.name}</h3>
              <span
                class={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusTone(
                  status()
                )}`}
              >
                {statusLabel(status())}
              </span>
            </div>
            <div class="mt-1 text-xs text-gray-600 dark:text-gray-300">{scheduleLabel()}</div>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            type="button"
            onClick={props.onRun}
            disabled={!props.supported || props.busy}
            class={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              !props.supported || props.busy
                ? "border-gray-300 dark:border-gray-700 text-gray-500 dark:text-gray-500"
                : "border-gray-300 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-900 hover:text-black dark:hover:text-white"
            }`}
          >
            <Play size={12} />
            Run
          </button>
          <button
            type="button"
            onClick={props.onDelete}
            disabled={!props.supported || props.busy}
            class={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              !props.supported || props.busy
                ? "border-gray-300 dark:border-gray-700 text-gray-500 dark:text-gray-500"
                : "border-red-6 dark:border-red-700 text-red-10 dark:text-red-400 hover:bg-red-3 dark:hover:bg-red-900"
            }`}
          >
            <Trash2 size={12} />
            Delete
          </button>
        </div>
      </div>

      <div class="grid gap-3 md:grid-cols-2">
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-3">
          <div class="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">{summary().label}</div>
          <div
            class={`mt-1 text-sm text-black dark:text-white break-words ${summary().mono ? "font-mono" : ""}`}
          >
            {summary().value}
          </div>
        </div>
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-3 space-y-2">
          <div class="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">Run context</div>
          <div class="space-y-2 text-xs text-gray-600 dark:text-gray-300">
            <div class="flex items-center gap-2">
              <FolderOpen size={14} class="text-gray-500 dark:text-gray-400" />
              <span class="font-mono text-black dark:text-white break-all">
                {props.job.workdir ?? "Default"}
              </span>
            </div>
            <Show when={props.job.run?.attachUrl ?? props.job.attachUrl}>
              <div class="flex items-center gap-2">
                <Terminal size={14} class="text-gray-500 dark:text-gray-400" />
                <span class="font-mono text-black dark:text-white break-all">
                  {props.job.run?.attachUrl ?? props.job.attachUrl}
                </span>
              </div>
            </Show>
            <Show when={props.job.source}>
              <div class="text-[11px] text-gray-500 dark:text-gray-400">Source: {props.job.source}</div>
            </Show>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-4 text-xs text-gray-600 dark:text-gray-300">
        <div class="flex items-center gap-1">
          <Clock size={12} />
          Last run {toRelative(props.job.lastRunAt)}
        </div>
        <div>Created {toRelative(props.job.createdAt)}</div>
        <Show when={props.job.run?.agent}>
          <div>Agent {props.job.run?.agent}</div>
        </Show>
        <Show when={props.job.run?.model}>
          <div>Model {props.job.run?.model}</div>
        </Show>
      </div>
    </div>
  );
};

export default function ScheduledTasksView(props: ScheduledTasksViewProps) {
  const platform = usePlatform();
  const [installingScheduler, setInstallingScheduler] = createSignal(false);
  const [schedulerInstallRequested, setSchedulerInstallRequested] = createSignal(false);
  const supported = createMemo(() => {
    if (props.source === "remote") return props.sourceReady;
    return (
      isTauriRuntime() &&
      props.schedulerInstalled &&
      !schedulerInstallRequested()
    );
  });
  const schedulerGateActive = createMemo(() => {
    if (props.source !== "local") return false;
    if (!isTauriRuntime()) return false;
    return !props.schedulerInstalled || schedulerInstallRequested();
  });
  const schedulerGateMode = createMemo(() => (props.schedulerInstalled ? "reload" : "install"));
  const automationDisabled = createMemo(() => props.newTaskDisabled || schedulerGateActive());
  const supportNote = createMemo(() => {
    if (props.source === "remote") {
      return props.sourceReady ? null : "SHIFT server unavailable. Connect to sync scheduled tasks.";
    }
    if (!isTauriRuntime()) return "Scheduled tasks require the desktop app.";
    if (!props.schedulerInstalled || schedulerInstallRequested()) return null;
    return null;
  });
  const sourceDescription = createMemo(() =>
    props.source === "remote"
      ? "Automations that run on a schedule from the connected SHIFT server."
      : "Automations that run on a schedule from this device."
  );
  const sourceLabel = createMemo(() =>
    props.source === "remote" ? "From SHIFT server" : "From local scheduler"
  );
  const schedulerLabel = createMemo(() => (props.source === "remote" ? "SHIFT server" : "Local"));
  const schedulerHint = createMemo(() =>
    props.source === "remote" ? "Remote instance" : "Launchd or systemd"
  );
  const schedulerUnavailableHint = createMemo(() =>
    props.source === "remote" ? "SHIFT server unavailable" : "Desktop-only"
  );
  const deleteDescription = createMemo(() =>
    props.source === "remote"
      ? "This removes the schedule and deletes the job definition from the connected SHIFT server."
      : "This removes the schedule and deletes the job definition from your machine."
  );

  const lastUpdatedLabel = createMemo(() => {
    if (!props.lastUpdatedAt) return "Not synced yet";
    return formatRelativeTime(props.lastUpdatedAt);
  });

  const [deleteTarget, setDeleteTarget] = createSignal<ScheduledJob | null>(null);
  const [deleteBusy, setDeleteBusy] = createSignal(false);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = createSignal(false);
  const [automationName, setAutomationName] = createSignal("Daily bug scan");
  const [automationProject, setAutomationProject] = createSignal(props.activeWorkspaceRoot);
  const [automationPrompt, setAutomationPrompt] = createSignal(
    "Scan recent commits and flag riskier diffs."
  );
  const [scheduleMode, setScheduleMode] = createSignal<"daily" | "interval">("daily");
  const [scheduleTime, setScheduleTime] = createSignal("09:00");
  const [scheduleDays, setScheduleDays] = createSignal(["mo", "tu", "we", "th", "fr"]);
  const [intervalHours, setIntervalHours] = createSignal(6);
  const [campaignName, setCampaignName] = createSignal("New ROI Campaign");
  const [campaignProduct, setCampaignProduct] = createSignal("");
  const [campaignOffer, setCampaignOffer] = createSignal("");
  const [campaignGoal, setCampaignGoal] = createSignal("Generate warm leads");
  const [campaignBudget, setCampaignBudget] = createSignal("5000");
  const [campaignBusyId, setCampaignBusyId] = createSignal<string | null>(null);
  const [campaignCreateBusy, setCampaignCreateBusy] = createSignal(false);
  const [campaignActionError, setCampaignActionError] = createSignal<string | null>(null);
  const [campaignActionStatus, setCampaignActionStatus] = createSignal<string | null>(null);
  const [lastMcpRunDetails, setLastMcpRunDetails] = createSignal<{
    timeline: Array<{ step: string; status: string; detail?: string }>;
    fixClassification: string | null;
    runId: string;
  } | null>(null);
  const [report24h, setReport24h] = createSignal<{
    periodHours: number;
    generatedAt: number;
    summary: {
      totalCampaigns: number;
      activeCount: number;
      pausedCount: number;
      failedCount: number;
      runsInWindow: number;
      totalSpend: number;
      totalLeads: number;
      conversionsSuccess: number;
      conversionsFailed: number;
      conversionsMixed: number;
      recommendations: string[];
    };
  } | null>(null);
  const [report24hBusy, setReport24hBusy] = createSignal(false);
  const [campaignFeedbackDrafts, setCampaignFeedbackDrafts] = createSignal<Record<string, CampaignFeedbackDraft>>({});
  const [campaignFilter, setCampaignFilter] = createSignal<"all" | "active" | "breach" | "failed">("all");
  const [campaignSort, setCampaignSort] = createSignal<"roi_desc" | "roi_asc" | "updated_desc" | "name_asc">(
    "roi_desc",
  );
  const [selectedCampaignIds, setSelectedCampaignIds] = createSignal<Set<string>>(new Set());
  const [campaignBulkBusy, setCampaignBulkBusy] = createSignal(false);

  const confirmDelete = async () => {
    const target = deleteTarget();
    if (!target) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await props.deleteJob(target.slug);
      setDeleteTarget(null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDeleteError(message || "Failed to delete job.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const cronExpression = createMemo(() => {
    if (scheduleMode() === "interval") {
      return buildCronFromInterval(intervalHours());
    }
    return buildCronFromDaily(scheduleTime(), scheduleDays());
  });

  const createPromptValue = createMemo(() =>
    buildAutomationPrompt({
      name: automationName(),
      prompt: automationPrompt(),
      schedule: cronExpression(),
      workdir: automationProject(),
    })
  );

  const canCreateAutomation = createMemo(() => !!createPromptValue());

  const openSchedulerDocs = () => {
    platform.openLink("https://github.com/different-ai/opencode-scheduler");
  };

  const handleInstallScheduler = async () => {
    if (installingScheduler() || !props.canEditPlugins) return;
    setInstallingScheduler(true);
    setSchedulerInstallRequested(true);
    try {
      await Promise.resolve(props.addPlugin("opencode-scheduler"));
    } finally {
      setInstallingScheduler(false);
    }
  };

  const openCreateModal = () => {
    if (automationDisabled()) return;
    const root = props.activeWorkspaceRoot.trim();
    if (!automationProject().trim() && root) {
      setAutomationProject(root);
    }
    setCreateModalOpen(true);
  };

  const openCreateModalFromTemplate = (template: (typeof automationTemplates)[number]) => {
    if (automationDisabled()) return;
    const root = props.activeWorkspaceRoot.trim();
    if (root) {
      setAutomationProject(root);
    }
    setAutomationName(template.name);
    setAutomationPrompt(template.prompt);
    setScheduleMode(template.scheduleMode);
    if (template.scheduleMode === "interval") {
      setIntervalHours(template.intervalHours ?? 6);
    } else {
      setScheduleTime(template.scheduleTime ?? "09:00");
      setScheduleDays(template.scheduleDays ?? ["mo", "tu", "we", "th", "fr"]);
    }
    setCreateModalOpen(true);
  };

  const handleCreateAutomation = () => {
    if (automationDisabled()) return;
    const promptValue = createPromptValue();
    if (!promptValue) return;
    props.setPrompt(promptValue);
    props.createSessionAndOpen();
    setCreateModalOpen(false);
  };

  const runAutomationNow = (job: ScheduledJob) => {
    const run = job.run;
    const workdir = (job.workdir ?? props.activeWorkspaceRoot ?? "").trim();
    const schedule = humanizeCron(job.schedule);

    if (run?.prompt || job.prompt) {
      const promptBody = (run?.prompt ?? job.prompt ?? "").trim();
      const workdirHint = workdir ? `\n\nRun from ${workdir}.` : "";
      props.setPrompt(`Run this automation now: ${job.name}.\nSchedule: ${schedule}.\n\n${promptBody}${workdirHint}`.trim());
      props.createSessionAndOpen();
      return;
    }

    if (run?.command) {
      const args = run.arguments ? ` ${run.arguments}` : "";
      const cmd = `${run.command}${args}`.trim();
      const workdirHint = workdir ? `\n\nRun from ${workdir}.` : "";
      props.setPrompt(
        `Run this automation now: ${job.name}.\nSchedule: ${schedule}.\n\nRun the following command:\n${cmd}${workdirHint}`.trim()
      );
      props.createSessionAndOpen();
      return;
    }

    props.setPrompt(`Run this automation now: ${job.name}.\nSchedule: ${schedule}.`);
    props.createSessionAndOpen();
  };

  const toggleDay = (id: string) => {
    setScheduleDays((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return Array.from(next);
    });
  };

  const updateIntervalHours = (value: string) => {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return;
    const bounded = Math.min(24, Math.max(1, parsed));
    setIntervalHours(bounded);
  };

  const getCampaignFeedbackDraft = (campaign: CampaignItem): CampaignFeedbackDraft => {
    const current = campaignFeedbackDrafts()[campaign.id];
    if (current) return current;
    return {
      spend: campaign.metrics?.spend != null ? String(campaign.metrics.spend) : "",
      leads: campaign.metrics?.leads != null ? String(campaign.metrics.leads) : "",
      revenue: campaign.metrics?.revenue != null ? String(campaign.metrics.revenue) : "",
      roiPct: campaign.metrics?.roiPct != null ? String(campaign.metrics.roiPct) : "",
      notes: "",
    };
  };

  const updateCampaignDraft = (campaignId: string, key: keyof CampaignFeedbackDraft, value: string) => {
    setCampaignFeedbackDrafts((current) => {
      const next = { ...current };
      const prev = next[campaignId] ?? { spend: "", leads: "", revenue: "", roiPct: "", notes: "" };
      next[campaignId] = {
        ...prev,
        [key]: value,
      };
      return next;
    });
  };

  const parseOptionalMetric = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  const computeCampaignRoi = (campaign: CampaignItem): number | undefined => {
    const draft = getCampaignFeedbackDraft(campaign);
    const roiFromDraft = parseOptionalMetric(draft.roiPct);
    if (roiFromDraft != null) return roiFromDraft;
    const revenue = parseOptionalMetric(draft.revenue) ?? campaign.metrics?.revenue;
    const spend = parseOptionalMetric(draft.spend) ?? campaign.metrics?.spend;
    if (revenue != null && spend != null && spend > 0) {
      return ((revenue - spend) / spend) * 100;
    }
    return campaign.metrics?.roiPct;
  };

  const computeCampaignSpend = (campaign: CampaignItem): number | undefined => {
    const draft = getCampaignFeedbackDraft(campaign);
    return parseOptionalMetric(draft.spend) ?? campaign.metrics?.spend;
  };

  const computeCampaignLeads = (campaign: CampaignItem): number | undefined => {
    const draft = getCampaignFeedbackDraft(campaign);
    return parseOptionalMetric(draft.leads) ?? campaign.metrics?.leads;
  };

  const computeCampaignCpl = (campaign: CampaignItem): number | undefined => {
    const spend = computeCampaignSpend(campaign);
    const leads = computeCampaignLeads(campaign);
    if (spend == null || leads == null || leads <= 0) return undefined;
    return spend / leads;
  };

  const campaignGuardrailBreaches = (campaign: CampaignItem): string[] => {
    const breaches: string[] = [];
    const roi = computeCampaignRoi(campaign);
    const spend = computeCampaignSpend(campaign);
    const cpl = computeCampaignCpl(campaign);
    if (campaign.guardrails.minRoiPct != null && roi != null && roi < campaign.guardrails.minRoiPct) {
      breaches.push("ROI below minimum");
    }
    if (spend != null && spend > campaign.guardrails.maxBudget) {
      breaches.push("Budget exceeded");
    }
    if (campaign.guardrails.maxDailySpend != null && spend != null && spend > campaign.guardrails.maxDailySpend) {
      breaches.push("Daily spend exceeded");
    }
    if (campaign.guardrails.targetCpl != null && cpl != null && cpl > campaign.guardrails.targetCpl) {
      breaches.push("CPL above target");
    }
    return breaches;
  };

  const campaignGuardrailBreached = (campaign: CampaignItem): boolean => {
    return campaignGuardrailBreaches(campaign).length > 0;
  };

  const campaignChannelRunSummary = (campaign: CampaignItem): string => {
    const runs = campaign.channelRuns;
    if (!runs?.length) return "";
    const ok = runs.filter((r) => r.status === "succeeded").length;
    const failed = runs.filter((r) => r.status === "failed").length;
    if (failed > 0) return `Channels: ${ok}/${runs.length} ok, ${failed} failed`;
    return `Channels: ${ok}/${runs.length} ok`;
  };

  const runCampaignChannels = async (campaign: CampaignItem) => {
    if (campaignBusyId() || campaignBulkBusy()) return;
    setCampaignBusyId(campaign.id);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      const result = await Promise.resolve(
        props.runCampaignChannels(campaign.id, { maxRetries: 2 }),
      );
      if (result && typeof result === "object" && "failureCount" in result) {
        setCampaignActionStatus(
          result.failureCount > 0
            ? `Channels: ${result.failureCount} failed. Retried ${result.channelRuns?.length ?? 0} channel(s).`
            : `Channels: all ${result.channelRuns?.length ?? 0} ok.`,
        );
      }
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const learnRelaunchCampaign = async (campaign: CampaignItem) => {
    if (campaignBusyId() || campaignBulkBusy()) return;
    if (campaign.status !== "paused" && campaign.status !== "failed") return;
    const confirmed = window.confirm(
      `Learn & relaunch "${campaign.name}"? This will re-run simulation (if configured) and then run the campaign again.`,
    );
    if (!confirmed) return;
    setCampaignBusyId(campaign.id);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      const result = await Promise.resolve(props.learnRelaunchCampaign(campaign.id));
      if (result && typeof result === "object") {
        setCampaignActionStatus(
          `Relaunched ${campaign.name}. Status: ${result.status}. Channels: ${result.channelFailureCount ?? 0} failed.`,
        );
      }
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const fetchReport24h = async () => {
    setReport24hBusy(true);
    setReport24h(null);
    setCampaignActionError(null);
    try {
      const data = await props.getAgentLabReport24h();
      setReport24h(data);
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setReport24hBusy(false);
    }
  };

  const formatPct = (value?: number) => {
    if (value == null || !Number.isFinite(value)) return "ROI n/a";
    return `ROI ${value.toFixed(1)}%`;
  };

  const roiBadgeTone = (value?: number) => {
    if (value == null || !Number.isFinite(value)) {
      return "border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200";
    }
    if (value < 0) {
      return "border-red-7/50 bg-red-3/50 text-red-11";
    }
    if (value < 20) {
      return "border-amber-7/50 bg-amber-3/50 text-amber-11";
    }
    return "border-emerald-7/50 bg-emerald-3/50 text-emerald-11";
  };

  const createCampaign = async () => {
    if (campaignCreateBusy()) return;
    const budget = Number.parseFloat(campaignBudget());
    if (!campaignName().trim() || !campaignProduct().trim() || !campaignOffer().trim() || !campaignGoal().trim()) {
      setCampaignActionError("Campaign name, product, offer, and goal are required.");
      return;
    }
    if (!Number.isFinite(budget) || budget <= 0) {
      setCampaignActionError("Budget must be a positive number.");
      return;
    }
    setCampaignCreateBusy(true);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      await Promise.resolve(
        props.upsertCampaign({
          name: campaignName().trim(),
          product: campaignProduct().trim(),
          offer: campaignOffer().trim(),
          goal: campaignGoal().trim(),
          budget,
          status: "draft",
          guardrails: {
            maxBudget: budget,
            targetCpl: budget / 20,
            minRoiPct: 10,
          },
        }),
      );
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignCreateBusy(false);
    }
  };

  const runCampaign = async (campaignId: string) => {
    if (campaignBusyId()) return;
    setCampaignBusyId(campaignId);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      await Promise.resolve(props.runCampaign(campaignId));
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const simulateCampaign = async (campaign: CampaignItem) => {
    if (campaignBusyId() || campaignBulkBusy()) return;
    setCampaignBusyId(campaign.id);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      const result = await Promise.resolve(props.simulateCampaign(campaign.id));
      if (!result || typeof result !== "object" || !("simulation" in result)) {
        throw new Error("Invalid simulation response.");
      }
      const sim = result.simulation;
      setCampaignActionStatus(
        `Simulation ready for ${campaign.name}${sim.confidence != null ? ` (confidence ${String(sim.confidence)})` : ""}.`,
      );
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const deleteCampaign = async (campaignId: string) => {
    if (campaignBusyId()) return;
    setCampaignBusyId(campaignId);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      await Promise.resolve(props.deleteCampaign(campaignId));
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const markCampaignOutcome = async (campaign: CampaignItem, outcome: "success" | "failed") => {
    const campaignId = campaign.id;
    if (campaignBusyId()) return;
    setCampaignBusyId(campaignId);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      const draft = getCampaignFeedbackDraft(campaign);
      const metrics = {
        spend: parseOptionalMetric(draft.spend),
        leads: parseOptionalMetric(draft.leads),
        revenue: parseOptionalMetric(draft.revenue),
        roiPct: parseOptionalMetric(draft.roiPct),
      };
      await Promise.resolve(
        props.submitCampaignFeedback(campaignId, {
          outcome,
          notes:
            draft.notes.trim() ||
            (outcome === "success"
              ? "Manual review: campaign performing well."
              : "Manual review: campaign underperforming."),
          metrics,
        }),
      );
      setCampaignFeedbackDrafts((current) => {
        const next = { ...current };
        delete next[campaignId];
        return next;
      });
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const exportCampaignWorkflow = async (campaign: CampaignItem) => {
    if (campaignBusyId() || campaignBulkBusy()) return;
    setCampaignBusyId(campaign.id);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      const result = await Promise.resolve(props.exportCampaignWorkflow(campaign.id));
      if (!result || typeof result !== "object" || !("workflow" in result)) {
        throw new Error("Invalid workflow export response.");
      }
      const payload = JSON.stringify(result.workflow, null, 2);
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeName = campaign.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || campaign.id;
      link.href = url;
      link.download = `${safeName}-n8n-workflow.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const runCampaignWorkflowMcp = async (campaign: CampaignItem, options?: { dryRun?: boolean; maxRetries?: number }) => {
    if (campaignBusyId() || campaignBulkBusy()) return;
    setCampaignBusyId(campaign.id);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    setLastMcpRunDetails(null);
    try {
      const dryRun = options?.dryRun !== false;
      const maxRetries = options?.maxRetries ?? 3;
      if (!dryRun) {
        const confirmed = window.confirm(
          `Run LIVE MCP self-heal for "${campaign.name}"?\n\nThis may create/update workflows through MCP tools.`,
        );
        if (!confirmed) return;
      }
      const result = await Promise.resolve(
        props.runCampaignWorkflowMcp(campaign.id, {
          maxRetries,
          dryRun,
        }),
      );
      if (!result || typeof result !== "object" || !("sessionId" in result) || !("runId" in result)) {
        throw new Error("Invalid MCP workflow run response.");
      }
      const syncStatus = "syncStatus" in result ? String(result.syncStatus) : "running";
      const summary = "summary" in result && typeof result.summary === "string" ? result.summary : "";
      const fixClass =
        "fixClassification" in result && typeof result.fixClassification === "string" && result.fixClassification
          ? result.fixClassification.replace(/_/g, " ")
          : "";
      const timeline =
        "timeline" in result && Array.isArray(result.timeline) ? (result.timeline as { step: string; status: string }[]) : [];
      let statusLine = `MCP self-heal ${syncStatus} for ${campaign.name}. Run ${String(result.runId)}, session ${String(result.sessionId)} (${dryRun ? "dry-run" : "live"}, retries ${String(result.maxRetries)}).`;
      if (summary) statusLine += ` ${summary}`;
      if (fixClass) statusLine += ` Fix: ${fixClass}.`;
      setCampaignActionStatus(statusLine);
      setLastMcpRunDetails(
        timeline.length > 0 || fixClass
          ? { timeline, fixClassification: fixClass || null, runId: String(result.runId) }
          : null,
      );
      props.refreshCampaigns({ force: true });
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBusyId(null);
    }
  };

  const sortedFilteredCampaigns = createMemo(() => {
    const filtered = props.campaigns.filter((campaign) => {
      if (campaignFilter() === "active") return campaign.status === "active";
      if (campaignFilter() === "breach") return campaignGuardrailBreached(campaign);
      if (campaignFilter() === "failed") return campaign.status === "failed";
      return true;
    });

    const withRoi = filtered.map((campaign) => ({
      campaign,
      roi: computeCampaignRoi(campaign),
      updatedAt: campaign.updatedAt ?? campaign.createdAt,
    }));

    const sorted = withRoi.sort((a, b) => {
      const mode = campaignSort();
      if (mode === "name_asc") return a.campaign.name.localeCompare(b.campaign.name);
      if (mode === "updated_desc") return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      if (mode === "roi_asc") {
        const ar = a.roi ?? Number.POSITIVE_INFINITY;
        const br = b.roi ?? Number.POSITIVE_INFINITY;
        return ar - br;
      }
      const ar = a.roi ?? Number.NEGATIVE_INFINITY;
      const br = b.roi ?? Number.NEGATIVE_INFINITY;
      return br - ar;
    });

    return sorted.map((entry) => entry.campaign);
  });

  const selectedVisibleCampaignCount = createMemo(() => {
    const selected = selectedCampaignIds();
    return sortedFilteredCampaigns().filter((campaign) => selected.has(campaign.id)).length;
  });

  const toggleCampaignSelection = (campaignId: string, checked: boolean) => {
    setSelectedCampaignIds((current) => {
      const next = new Set(current);
      if (checked) next.add(campaignId);
      else next.delete(campaignId);
      return next;
    });
  };

  const toggleSelectAllVisible = (checked: boolean) => {
    setSelectedCampaignIds((current) => {
      const next = new Set(current);
      for (const campaign of sortedFilteredCampaigns()) {
        if (checked) next.add(campaign.id);
        else next.delete(campaign.id);
      }
      return next;
    });
  };

  const bulkPauseSelectedCampaigns = async () => {
    if (campaignBulkBusy()) return;
    const selected = Array.from(selectedCampaignIds());
    if (!selected.length) return;
    const byId = new Map(props.campaigns.map((campaign) => [campaign.id, campaign]));
    setCampaignBulkBusy(true);
    setCampaignActionError(null);
    setCampaignActionStatus(null);
    try {
      for (const campaignId of selected) {
        const campaign = byId.get(campaignId);
        if (!campaign) continue;
        await Promise.resolve(
          props.upsertCampaign({
            id: campaign.id,
            name: campaign.name,
            product: campaign.product,
            offer: campaign.offer,
            goal: campaign.goal,
            budget: campaign.budget,
            audience: campaign.audience,
            locations: campaign.locations,
            channels: campaign.channels,
            status: "paused",
            simulationSummary: campaign.simulationSummary,
            guardrails: campaign.guardrails,
          }),
        );
      }
      setSelectedCampaignIds(new Set<string>());
      await Promise.resolve(props.refreshCampaigns({ force: true }));
    } catch (error) {
      setCampaignActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setCampaignBulkBusy(false);
    }
  };

  return (
    <section class="space-y-10">
      <div class="flex flex-wrap items-center justify-end gap-4">
        <button
          type="button"
          onClick={openSchedulerDocs}
          class="text-xs font-medium text-gray-600 dark:text-gray-300 transition-colors hover:text-black dark:hover:text-white"
        >
          Learn more
        </button>
        <button
          type="button"
          onClick={() => props.refreshJobs({ force: true })}
          disabled={!supported() || props.busy}
          class={`flex items-center gap-1.5 text-xs font-medium transition-colors ${
            !supported() || props.busy
              ? "text-gray-500 dark:text-gray-500"
              : "text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white"
          }`}
        >
          <RefreshCw size={14} class={props.busy ? "animate-spin" : ""} />
          {props.busy ? "Refreshing" : "Refresh"}
        </button>
        <button
          type="button"
          onClick={openCreateModal}
          disabled={automationDisabled()}
          class={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            automationDisabled()
              ? "bg-gray-100 text-gray-500"
              : "bg-gray-12 text-gray-1 hover:bg-gray-11"
          }`}
        >
          <Plus size={14} />
          New automation
        </button>
      </div>

      <div class="pt-8 text-center">
        <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black shadow-sm">
          <Terminal size={28} class="text-gray-600 dark:text-gray-400" />
        </div>
        <div class="flex items-center justify-center gap-2">
          <h2 class="text-2xl font-semibold text-black dark:text-white">Automations</h2>
          <span class="rounded border border-gray-200 dark:border-gray-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-tight text-gray-500 dark:text-gray-400">
            Beta
          </span>
        </div>
        <p class="mt-2 text-sm text-gray-600 dark:text-gray-300">{sourceDescription()}</p>
      </div>

      <Show when={schedulerGateActive()}>
        <div class="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-5 py-5 shadow-sm">
          <div class="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div class="flex items-start gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black">
                <PlugZap size={18} class="text-gray-600 dark:text-gray-400" />
              </div>
              <div>
                <div class="text-sm font-semibold text-black dark:text-white">
                  {schedulerGateMode() === "reload"
                    ? "Reload SHIFT to activate automations"
                    : "Install the scheduler to unlock automations"}
                </div>
                <div class="mt-1 text-xs text-gray-600 dark:text-gray-300">
                  {schedulerGateMode() === "reload"
                    ? "OpenCode loads plugins at startup. Reload SHIFT to activate opencode-scheduler."
                    : "Automations run through the opencode-scheduler plugin. Add it to this workspace to enable scheduling."}
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={handleInstallScheduler}
                disabled={!props.canEditPlugins || installingScheduler()}
              >
                {installingScheduler() ? "Installing..." : "Install scheduler"}
              </Button>
              <Button
                variant="outline"
                onClick={() => void props.reloadWorkspaceEngine()}
                disabled={!props.canReloadWorkspace || props.reloadBusy || !props.schedulerInstalled}
              >
                {props.reloadBusy ? "Reloading..." : "Reload SHIFT"}
              </Button>
              <button
                type="button"
                onClick={openSchedulerDocs}
                class="text-xs font-medium text-gray-600 dark:text-gray-300 transition-colors hover:text-black dark:hover:text-white"
              >
                View docs
              </button>
            </div>
          </div>
        </div>
      </Show>

      <Show when={supportNote()}>
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-5 py-4 text-sm text-gray-600 dark:text-gray-300">
          {supportNote()}
        </div>
      </Show>

      <Show when={props.status}>
        <div class="rounded-xl border border-red-7/40 bg-red-3/60 px-5 py-4 text-sm text-red-11">
          {props.status}
        </div>
      </Show>

      <section class="space-y-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="text-base font-semibold text-black dark:text-white">Campaign Studio</h3>
            <p class="text-xs text-gray-600 dark:text-gray-300">
              Plan, run, and score ROI-focused campaigns.
              <Show when={props.campaignsUpdatedAt}>
                {(time) => <span class="ml-2">Updated {formatRelativeTime(time())}</span>}
              </Show>
            </p>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchReport24h()}
              class="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200"
              disabled={report24hBusy()}
            >
              {report24hBusy() ? "Loading…" : "24h report"}
            </button>
            <button
              type="button"
              onClick={() => props.refreshCampaigns({ force: true })}
              class="text-xs font-medium text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white"
              disabled={props.campaignsBusy}
            >
              {props.campaignsBusy ? "Refreshing..." : "Refresh campaigns"}
            </button>
          </div>
        </div>

        <Show when={props.campaignsStatus}>
          <div class="rounded-lg border border-gray-200 dark:border-gray-800 px-3 py-2 text-xs text-gray-600 dark:text-gray-300">
            {props.campaignsStatus}
          </div>
        </Show>

        <Show when={campaignActionError()}>
          <div class="rounded-lg border border-red-7/40 bg-red-3/60 px-3 py-2 text-xs text-red-11">
            {campaignActionError()}
          </div>
        </Show>

        <Show when={campaignActionStatus()}>
          <div class="rounded-lg border border-emerald-7/40 bg-emerald-3/50 px-3 py-2 text-xs text-emerald-11">
            {campaignActionStatus()}
          </div>
        </Show>

        <Show when={lastMcpRunDetails()}>
          {(details) => (
            <div class="rounded-lg border border-violet-7/40 bg-violet-3/30 px-3 py-2 text-xs space-y-1.5">
              <div class="font-medium text-violet-11">MCP run {details().runId}</div>
              {details().fixClassification && (
                <div class="text-violet-11">
                  Fix classification: <span class="font-mono capitalize">{details().fixClassification}</span>
                </div>
              )}
              {details().timeline.length > 0 && (
                <div class="text-violet-11">
                  Timeline:{" "}
                  {details().timeline.map((t) => `${t.step} (${t.status})`).join(" → ")}
                </div>
              )}
            </div>
          )}
        </Show>

        <Show when={report24h()}>
          {(report) => (
            <div class="rounded-lg border border-indigo-7/40 bg-indigo-3/30 px-3 py-2 text-xs space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-indigo-11">24h report</span>
                <button
                  type="button"
                  class="text-indigo-11 hover:underline"
                  onClick={() => setReport24h(null)}
                >
                  Dismiss
                </button>
              </div>
              <div class="text-indigo-11 grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-4">
                <span>Campaigns: {report().summary.totalCampaigns}</span>
                <span>Active: {report().summary.activeCount}</span>
                <span>Spend: {report().summary.totalSpend.toFixed(2)}</span>
                <span>Leads: {report().summary.totalLeads}</span>
                <span>Success: {report().summary.conversionsSuccess}</span>
                <span>Failed: {report().summary.conversionsFailed}</span>
              </div>
              {report().summary.recommendations.length > 0 && (
                <div class="text-indigo-11">
                  <div class="font-medium mt-1">Recommendations</div>
                  <ul class="list-disc list-inside mt-0.5 space-y-0.5">
                    <For each={report().summary.recommendations}>
                      {(rec) => <li>{rec}</li>}
                    </For>
                  </ul>
                </div>
              )}
            </div>
          )}
        </Show>

        <div class="grid gap-3 md:grid-cols-2">
          <input
            class="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm"
            placeholder="Campaign name"
            value={campaignName()}
            onInput={(event) => setCampaignName(event.currentTarget.value)}
          />
          <input
            class="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm"
            placeholder="Product"
            value={campaignProduct()}
            onInput={(event) => setCampaignProduct(event.currentTarget.value)}
          />
          <input
            class="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm"
            placeholder="Offer"
            value={campaignOffer()}
            onInput={(event) => setCampaignOffer(event.currentTarget.value)}
          />
          <input
            class="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm"
            placeholder="Goal"
            value={campaignGoal()}
            onInput={(event) => setCampaignGoal(event.currentTarget.value)}
          />
          <input
            class="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm"
            placeholder="Budget"
            value={campaignBudget()}
            onInput={(event) => setCampaignBudget(event.currentTarget.value)}
          />
          <button
            type="button"
            onClick={() => void createCampaign()}
            class="rounded-lg bg-gray-12 text-gray-1 px-3 py-2 text-sm font-medium hover:bg-gray-11 disabled:opacity-60"
            disabled={campaignCreateBusy()}
          >
            {campaignCreateBusy() ? "Creating..." : "Create campaign"}
          </button>
        </div>

        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <select
              class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
              value={campaignFilter()}
              onChange={(event) =>
                setCampaignFilter(event.currentTarget.value as "all" | "active" | "breach" | "failed")
              }
            >
              <option value="all">All campaigns</option>
              <option value="active">Active only</option>
              <option value="breach">Guardrail breaches</option>
              <option value="failed">Failed only</option>
            </select>
            <select
              class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
              value={campaignSort()}
              onChange={(event) =>
                setCampaignSort(
                  event.currentTarget.value as "roi_desc" | "roi_asc" | "updated_desc" | "name_asc",
                )
              }
            >
              <option value="roi_desc">Sort: ROI high to low</option>
              <option value="roi_asc">Sort: ROI low to high</option>
              <option value="updated_desc">Sort: Recently updated</option>
              <option value="name_asc">Sort: Name A-Z</option>
            </select>
            <button
              type="button"
              class={`rounded-md border px-2 py-1 text-xs ${
                campaignFilter() === "failed"
                  ? "border-red-7/50 bg-red-3/50 text-red-11"
                  : "border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200"
              }`}
              onClick={() => setCampaignFilter(campaignFilter() === "failed" ? "all" : "failed")}
            >
              {campaignFilter() === "failed" ? "Show all" : "Only failures"}
            </button>
            <button
              type="button"
              class="rounded-md border border-amber-7/50 bg-amber-3/50 px-2 py-1 text-xs text-amber-11 disabled:opacity-60"
              disabled={!selectedCampaignIds().size || campaignBulkBusy()}
              onClick={() => void bulkPauseSelectedCampaigns()}
            >
              {campaignBulkBusy() ? "Pausing..." : `Pause selected (${selectedCampaignIds().size})`}
            </button>
            <label class="inline-flex items-center gap-1 text-[11px] text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                class="h-3.5 w-3.5"
                checked={
                  sortedFilteredCampaigns().length > 0 &&
                  selectedVisibleCampaignCount() === sortedFilteredCampaigns().length
                }
                onChange={(event) => toggleSelectAllVisible(event.currentTarget.checked)}
              />
              Select visible
            </label>
            <span class="text-[11px] text-gray-600 dark:text-gray-300">
              Showing {sortedFilteredCampaigns().length} of {props.campaigns.length}
            </span>
            <Show when={selectedCampaignIds().size}>
              <span class="text-[11px] text-gray-600 dark:text-gray-300">
                Selected {selectedCampaignIds().size}
              </span>
            </Show>
          </div>

          <For each={sortedFilteredCampaigns()}>
            {(campaign) => (
              <div class="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      class="h-3.5 w-3.5 shrink-0"
                      checked={selectedCampaignIds().has(campaign.id)}
                      onChange={(event) => toggleCampaignSelection(campaign.id, event.currentTarget.checked)}
                    />
                    <div class="text-sm font-semibold text-black dark:text-white truncate">{campaign.name}</div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span
                      class={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${campaignStatusTone(campaign.status)}`}
                    >
                      {campaign.status}
                    </span>
                    <span
                      class={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${roiBadgeTone(
                        computeCampaignRoi(campaign),
                      )}`}
                    >
                      {formatPct(computeCampaignRoi(campaign))}
                    </span>
                    <Show when={campaignGuardrailBreached(campaign)}>
                      <span
                        class="rounded-full border border-red-7/50 bg-red-3/60 px-2 py-0.5 text-[10px] font-semibold uppercase text-red-11"
                        title={campaignGuardrailBreaches(campaign).join(" | ")}
                      >
                        Guardrail breach ({campaignGuardrailBreaches(campaign).length})
                      </span>
                    </Show>
                  </div>
                </div>
                <div class="text-xs text-gray-600 dark:text-gray-300">
                  {campaign.product} • {campaign.offer} • Budget {campaign.budget}
                  <Show when={campaignChannelRunSummary(campaign)}>
                    {" "}
                    • <span class="text-gray-500 dark:text-gray-400">{campaignChannelRunSummary(campaign)}</span>
                  </Show>
                </div>
                <div class="grid gap-2 md:grid-cols-5">
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
                    placeholder="Spend"
                    value={getCampaignFeedbackDraft(campaign).spend}
                    onInput={(event) => updateCampaignDraft(campaign.id, "spend", event.currentTarget.value)}
                  />
                  <input
                    type="number"
                    min="0"
                    step="1"
                    class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
                    placeholder="Leads"
                    value={getCampaignFeedbackDraft(campaign).leads}
                    onInput={(event) => updateCampaignDraft(campaign.id, "leads", event.currentTarget.value)}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
                    placeholder="Revenue"
                    value={getCampaignFeedbackDraft(campaign).revenue}
                    onInput={(event) => updateCampaignDraft(campaign.id, "revenue", event.currentTarget.value)}
                  />
                  <input
                    type="number"
                    step="0.01"
                    class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
                    placeholder="ROI %"
                    value={getCampaignFeedbackDraft(campaign).roiPct}
                    onInput={(event) => updateCampaignDraft(campaign.id, "roiPct", event.currentTarget.value)}
                  />
                  <input
                    type="text"
                    class="rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-2 py-1 text-xs"
                    placeholder="Feedback note"
                    value={getCampaignFeedbackDraft(campaign).notes}
                    onInput={(event) => updateCampaignDraft(campaign.id, "notes", event.currentTarget.value)}
                  />
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="rounded-md border border-gray-300 dark:border-gray-700 px-2 py-1 text-xs"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void runCampaign(campaign.id)}
                  >
                    Run
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs text-slate-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void runCampaignChannels(campaign)}
                  >
                    Retry channels
                  </button>
                  <Show when={campaign.status === "paused" || campaign.status === "failed"}>
                    <button
                      type="button"
                      class="rounded-md border border-teal-300 dark:border-teal-700 px-2 py-1 text-xs text-teal-11"
                      disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                      onClick={() => void learnRelaunchCampaign(campaign)}
                    >
                      Learn & relaunch
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="rounded-md border border-indigo-300 dark:border-indigo-700 px-2 py-1 text-xs text-indigo-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void simulateCampaign(campaign)}
                  >
                    Simulate (MiroFish)
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-emerald-300 dark:border-emerald-700 px-2 py-1 text-xs text-emerald-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void markCampaignOutcome(campaign, "success")}
                  >
                    Mark success
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-amber-300 dark:border-amber-700 px-2 py-1 text-xs text-amber-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void markCampaignOutcome(campaign, "failed")}
                  >
                    Mark failed
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-blue-300 dark:border-blue-700 px-2 py-1 text-xs text-blue-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void exportCampaignWorkflow(campaign)}
                  >
                    Export n8n
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-violet-300 dark:border-violet-700 px-2 py-1 text-xs text-violet-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void runCampaignWorkflowMcp(campaign, { dryRun: true, maxRetries: 3 })}
                  >
                    MCP self-heal (dry)
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-fuchsia-300 dark:border-fuchsia-700 px-2 py-1 text-xs text-fuchsia-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void runCampaignWorkflowMcp(campaign, { dryRun: false, maxRetries: 3 })}
                  >
                    MCP self-heal (live)
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-red-300 dark:border-red-700 px-2 py-1 text-xs text-red-11"
                    disabled={campaignBusyId() === campaign.id || campaignBulkBusy()}
                    onClick={() => void deleteCampaign(campaign.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </For>
          <Show when={!sortedFilteredCampaigns().length}>
            <div class="text-xs text-gray-600 dark:text-gray-300">
              {props.campaigns.length ? "No campaigns match current filters." : "No campaigns yet."}
            </div>
          </Show>
        </div>
      </section>

      <Show when={deleteError()}>
        <div class="rounded-xl border border-red-7/40 bg-red-3/60 px-5 py-4 text-sm text-red-11">
          {deleteError()}
        </div>
      </Show>

      <Show
        when={props.jobs.length > 0}
        fallback={
          <div class={`space-y-4 ${schedulerGateActive() ? "opacity-60 pointer-events-none" : ""}`}>
            <div class="text-center text-sm text-gray-600 dark:text-gray-300">
              No automations yet. Pick a template or create your own automation prompt.
            </div>
            <div class="grid w-full max-w-5xl mx-auto grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <For each={automationTemplates}>
                {(card) => (
                  <AutomationCard
                    icon={card.icon}
                    description={card.description}
                    tone={card.tone}
                    onClick={() => openCreateModalFromTemplate(card)}
                    disabled={automationDisabled()}
                  />
                )}
              </For>
            </div>
            <button
              type="button"
              onClick={openSchedulerDocs}
              class="mx-auto block text-xs text-gray-600 dark:text-gray-300 transition-colors hover:text-black dark:hover:text-white"
            >
              Explore more
            </button>
          </div>
        }
      >
        <div class={`grid w-full grid-cols-1 gap-4 ${schedulerGateActive() ? "opacity-60 pointer-events-none" : ""}`}>
          <For each={props.jobs}>
            {(job) => (
              <AutomationJobCard
                job={job}
                supported={supported()}
                busy={props.busy || deleteBusy()}
                onDelete={() => setDeleteTarget(job)}
                onRun={() => runAutomationNow(job)}
              />
            )}
          </For>
        </div>
      </Show>

      <Show when={deleteTarget()}>
        <div class="fixed inset-0 z-50 bg-black/20 backdrop-blur-sm flex items-center justify-center p-4">
          <div class="bg-white dark:bg-black border border-gray-300 dark:border-gray-700 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden">
            <div class="p-6 space-y-4">
              <div class="flex items-start justify-between gap-4">
                <div>
                  <h3 class="text-lg font-semibold text-black dark:text-white">Delete automation?</h3>
                  <p class="text-sm text-gray-600 dark:text-gray-300 mt-1">{deleteDescription()}</p>
                </div>
              </div>
              <div class="rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 p-3 text-xs text-gray-600 dark:text-gray-300 font-mono break-all">
                {deleteTarget()?.name}
              </div>
              <div class="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleteBusy()}>
                  Cancel
                </Button>
                <Button variant="danger" onClick={confirmDelete} disabled={deleteBusy()}>
                  {deleteBusy() ? "Deleting" : "Delete"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </Show>

      <Show when={createModalOpen()}>
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-[2px] p-4">
          <div class="w-full max-w-2xl rounded-3xl bg-white dark:bg-black shadow-2xl overflow-hidden border border-gray-300 dark:border-gray-700">
            <div class="p-8 space-y-6">
              <div class="flex items-start justify-between gap-4">
                <div>
                  <h2 class="text-xl font-semibold text-black dark:text-white">Create automation</h2>
                  <p class="text-xs text-gray-600 dark:text-gray-300 mt-2">
                    Automations are scheduled by running a prompt in a new thread. We’ll prefill
                    a prompt for you to send.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  class="rounded-full p-1 text-gray-500 dark:text-gray-400 transition-colors hover:bg-gray-50 dark:hover:bg-gray-900 hover:text-black dark:hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              <div class="space-y-6">
                <div>
                  <label class="mb-2 block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Name
                  </label>
                  <input
                    type="text"
                    value={automationName()}
                    onInput={(event) => setAutomationName(event.currentTarget.value)}
                    class="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label class="mb-2 block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Projects
                  </label>
                  <input
                    type="text"
                    value={automationProject()}
                    onInput={(event) => setAutomationProject(event.currentTarget.value)}
                    placeholder="Choose a folder"
                    class="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label class="mb-2 block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Prompt
                  </label>
                  <div class="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-black p-3">
                    <textarea
                      rows={4}
                      value={automationPrompt()}
                      onInput={(event) => setAutomationPrompt(event.currentTarget.value)}
                      class="w-full resize-none bg-transparent text-sm text-black dark:text-white focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <div class="mb-2 flex items-center justify-between">
                    <label class="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Schedule
                    </label>
                    <div class="flex rounded-lg bg-gray-3 dark:bg-gray-900 p-0.5">
                      <button
                        type="button"
                        onClick={() => setScheduleMode("daily")}
                        class={`px-3 py-1 text-[10px] font-bold rounded-md transition-colors ${
                          scheduleMode() === "daily"
                            ? "bg-white dark:bg-black text-black dark:text-white shadow-sm"
                            : "text-gray-600 dark:text-gray-300"
                        }`}
                      >
                        Daily
                      </button>
                      <button
                        type="button"
                        onClick={() => setScheduleMode("interval")}
                        class={`px-3 py-1 text-[10px] font-bold rounded-md transition-colors ${
                          scheduleMode() === "interval"
                            ? "bg-white dark:bg-black text-black dark:text-white shadow-sm"
                            : "text-gray-600 dark:text-gray-300"
                        }`}
                      >
                        Interval
                      </button>
                    </div>
                  </div>
                  <Show
                    when={scheduleMode() === "daily"}
                    fallback={
                      <div class="flex flex-wrap items-center gap-3">
                        <div class="flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-black">
                          <span>Every</span>
                          <input
                            type="number"
                            min={1}
                            max={24}
                            value={intervalHours()}
                            onInput={(event) => updateIntervalHours(event.currentTarget.value)}
                            class="w-16 bg-transparent text-right focus:outline-none"
                          />
                          <span>hours</span>
                        </div>
                      </div>
                    }
                  >
                    <div class="flex flex-wrap items-center gap-3">
                      <div class="flex items-center justify-between rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-black">
                        <input
                          type="time"
                          value={scheduleTime()}
                          onInput={(event) => setScheduleTime(event.currentTarget.value)}
                          class="bg-transparent focus:outline-none"
                        />
                        <Clock size={16} class="text-gray-500" />
                      </div>
                      <div class="flex flex-wrap gap-1">
                        <For each={dayOptions}>
                          {(day) => (
                            <button
                              type="button"
                              onClick={() => toggleDay(day.id)}
                              class={`h-8 w-8 rounded-full text-[10px] font-bold transition-colors ${
                                scheduleDays().includes(day.id)
                                  ? "bg-black text-white"
                                  : "bg-gray-100 text-gray-600"
                              }`}
                            >
                              {day.label}
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>
                  <Show when={cronExpression()}>
                    <div class="mt-2 text-[11px] text-gray-8">
                      Cron: <span class="font-mono text-gray-12">{cronExpression()}</span>
                    </div>
                  </Show>
                </div>
              </div>
            </div>
            <div class="flex items-center justify-between gap-4 border-t border-gray-6 bg-gray-2/60 px-8 py-4">
              <button
                type="button"
                onClick={openSchedulerDocs}
                class="text-xs font-medium text-gray-600 dark:text-gray-300 transition-colors hover:text-black dark:hover:text-white"
              >
                View scheduler docs
              </button>
              <div class="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  class="px-4 py-2 text-xs font-medium text-gray-8 transition-colors hover:text-gray-12"
                >
                  Cancel
                </button>
                <button
                type="button"
                onClick={handleCreateAutomation}
                disabled={!canCreateAutomation() || automationDisabled()}
                class={`px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
                  !canCreateAutomation() || automationDisabled()
                    ? "bg-gray-3 text-gray-8 cursor-not-allowed"
                    : "bg-gray-12 text-gray-1 hover:bg-gray-11"
                }`}
              >
                Create
                </button>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </section>
  );
}
