import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { isTauriRuntime } from "../utils";
import type { ScheduledJob } from "./tauri";

export type OpenworkServerCapabilities = {
  skills: { read: boolean; write: boolean; source: "openwork" | "opencode" };
  hub?: {
    skills?: {
      read: boolean;
      install: boolean;
      repo?: { owner: string; name: string; ref: string };
    };
  };
  plugins: { read: boolean; write: boolean };
  mcp: { read: boolean; write: boolean };
  commands: { read: boolean; write: boolean };
  config: { read: boolean; write: boolean };
  sandbox?: { enabled: boolean; backend: "none" | "docker" | "container" };
  proxy?: { opencode: boolean; opencodeRouter: boolean };
  toolProviders?: {
    browser?: {
      enabled: boolean;
      placement: "in-sandbox" | "host-machine" | "client-machine" | "external";
      mode: "none" | "headless" | "interactive";
    };
    files?: {
      injection: boolean;
      outbox: boolean;
      inboxPath: string;
      outboxPath: string;
      maxBytes: number;
    };
  };
};

export type OpenworkServerStatus = "connected" | "disconnected" | "limited";

export type OpenworkServerDiagnostics = {
  ok: boolean;
  version: string;
  uptimeMs: number;
  readOnly: boolean;
  approval: { mode: "manual" | "auto"; timeoutMs: number };
  corsOrigins: string[];
  workspaceCount: number;
  activeWorkspaceId: string | null;
  workspace: OpenworkWorkspaceInfo | null;
  authorizedRoots: string[];
  server: { host: string; port: number; configPath?: string | null };
  tokenSource: { client: string; host: string };
};

export type OpenworkRuntimeServiceName = "openwork-server" | "opencode" | "opencode-router";

export type OpenworkRuntimeServiceSnapshot = {
  name: OpenworkRuntimeServiceName;
  enabled: boolean;
  running: boolean;
  targetVersion: string | null;
  actualVersion: string | null;
  upgradeAvailable: boolean;
};

export type OpenworkRuntimeSnapshot = {
  ok: boolean;
  orchestrator?: {
    version: string;
    startedAt: number;
  };
  worker?: {
    workspace: string;
    sandboxMode: string;
  };
  upgrade?: {
    status: "idle" | "running" | "failed";
    startedAt: number | null;
    finishedAt: number | null;
    error: string | null;
    operationId: string | null;
    services: OpenworkRuntimeServiceName[];
  };
  services: OpenworkRuntimeServiceSnapshot[];
};

export type OpenworkServerSettings = {
  urlOverride?: string;
  portOverride?: number;
  token?: string;
};

export type OpenworkWorkspaceInfo = {
  id: string;
  name: string;
  path: string;
  workspaceType: "local" | "remote";
  baseUrl?: string;
  directory?: string;
  opencode?: {
    baseUrl?: string;
    directory?: string;
    username?: string;
    password?: string;
  };
};

export type OpenworkWorkspaceList = {
  items: OpenworkWorkspaceInfo[];
  activeId?: string | null;
};

export type OpenworkPluginItem = {
  spec: string;
  source: "config" | "dir.project" | "dir.global";
  scope: "project" | "global";
  path?: string;
};

export type OpenworkSkillItem = {
  name: string;
  path: string;
  description: string;
  scope: "project" | "global";
  trigger?: string;
};

export type OpenworkSkillContent = {
  item: OpenworkSkillItem;
  content: string;
};

export type OpenworkHubSkillItem = {
  name: string;
  description: string;
  trigger?: string;
  source: {
    owner: string;
    repo: string;
    ref: string;
    path: string;
  };
};

export type OpenworkLinkSkillItem = {
  name: string;
  description: string;
  trigger?: string;
  sourcePath: string;
  installed?: boolean;
};

export type OpenworkSkillLinkPreview = {
  kind: "github-repo" | "raw-skill";
  normalizedUrl: string;
  source: string;
  items: OpenworkLinkSkillItem[];
};

export type OpenworkSkillLinkImportResult = {
  ok: boolean;
  kind: "github-repo" | "raw-skill";
  normalizedUrl: string;
  source: string;
  imported: Array<{
    name: string;
    sourceName: string;
    sourcePath: string;
    path: string;
    action: "added" | "updated";
  }>;
  skipped: number;
};

export type OpenworkWorkspaceFileContent = {
  path: string;
  content: string;
  bytes: number;
  updatedAt: number;
};

export type OpenworkWorkspaceFileWriteResult = {
  ok: boolean;
  path: string;
  bytes: number;
  updatedAt: number;
  revision?: string;
};

export type OpenworkFileSession = {
  id: string;
  workspaceId: string;
  createdAt: number;
  expiresAt: number;
  ttlMs: number;
  canWrite: boolean;
};

export type OpenworkFileCatalogEntry = {
  path: string;
  kind: "file" | "dir";
  size: number;
  mtimeMs: number;
  revision: string;
};

export type OpenworkFileSessionEvent = {
  id: string;
  seq: number;
  workspaceId: string;
  type: "write" | "delete" | "rename" | "mkdir";
  path: string;
  toPath?: string;
  revision?: string;
  timestamp: number;
};

export type OpenworkFileReadBatchResult = {
  items: Array<
    | {
        ok: true;
        path: string;
        kind: "file";
        bytes: number;
        updatedAt: number;
        revision: string;
        contentBase64: string;
      }
    | {
        ok: false;
        path: string;
        code: string;
        message: string;
        maxBytes?: number;
        size?: number;
      }
  >;
};

export type OpenworkFileWriteBatchResult = {
  items: Array<
    | {
        ok: true;
        path: string;
        bytes: number;
        updatedAt: number;
        revision: string;
        previousRevision?: string | null;
      }
    | {
        ok: false;
        path: string;
        code: string;
        message: string;
        expectedRevision?: string;
        currentRevision?: string | null;
        maxBytes?: number;
        size?: number;
      }
  >;
  cursor: number;
};

export type OpenworkFileOpsBatchResult = {
  items: Array<Record<string, unknown>>;
  cursor: number;
};

export type OpenworkCommandItem = {
  name: string;
  description?: string;
  template: string;
  agent?: string;
  model?: string | null;
  subtask?: boolean;
  scope: "workspace" | "global";
};

export type OpenworkCampaignStatus = "draft" | "active" | "paused" | "completed" | "failed";

export type OpenworkCampaignGuardrails = {
  maxBudget: number;
  maxDailySpend?: number;
  targetCpl?: number;
  minRoiPct?: number;
};

export type OpenworkCampaignMetrics = {
  spend?: number;
  leads?: number;
  revenue?: number;
  roiPct?: number;
};

export type OpenworkCampaignFeedback = {
  id: string;
  outcome: "success" | "failed" | "mixed";
  notes?: string;
  metrics?: OpenworkCampaignMetrics;
  createdAt: number;
};

export type OpenworkCampaignChannelRun = {
  channel: string;
  status: "pending" | "running" | "succeeded" | "failed";
  attempts: number;
  maxRetries: number;
  startedAt?: number;
  finishedAt?: number;
  sessionId?: string;
  error?: string;
};

export type OpenworkCampaignItem = {
  id: string;
  name: string;
  product: string;
  offer: string;
  goal: string;
  budget: number;
  audience?: string;
  locations: string[];
  channels: string[];
  status: OpenworkCampaignStatus;
  simulationSummary?: string;
  executionPrompt?: string;
  guardrails: OpenworkCampaignGuardrails;
  metrics?: OpenworkCampaignMetrics;
  channelRuns?: OpenworkCampaignChannelRun[];
  feedback: OpenworkCampaignFeedback[];
  createdAt: number;
  updatedAt?: number;
  lastRunAt?: number;
  lastRunSessionId?: string;
};

export type OpenworkMiroFishHealth = {
  ok: boolean;
  configured: boolean;
  enabled: boolean;
  baseUrl?: string;
  status?: number;
  body?: unknown;
  message?: string;
};

export type OpenworkAgentLabReport24h = {
  periodHours: number;
  generatedAt: number;
  windowStart: number;
  campaigns: Array<{
    id: string;
    name: string;
    status: OpenworkCampaignStatus;
    budget: number;
    lastRunAt?: number;
    spend?: number;
    leads?: number;
    roiPct?: number;
    feedbackOutcomes: { success: number; failed: number; mixed: number };
    guardrailBreached: boolean;
  }>;
  summary: {
    totalCampaigns: number;
    activeCount: number;
    pausedCount: number;
    failedCount: number;
    completedCount: number;
    runsInWindow: number;
    totalSpend: number;
    totalLeads: number;
    conversionsSuccess: number;
    conversionsFailed: number;
    conversionsMixed: number;
    recommendations: string[];
  };
};

export type OpenworkAgentLabStats = {
  campaignCount: number;
  runsLast24h: number;
  latestLastRunAt: number | null;
  updatedAt: number;
};

export type OpenworkCampaignSimulationResult = {
  summary: string;
  confidence?: number;
  audience?: string;
  locations: string[];
  channels: string[];
  metrics?: OpenworkCampaignMetrics;
  raw?: unknown;
};

export type OpenworkCampaignWorkflowExport = {
  ok: boolean;
  engine: "n8n";
  campaignId: string;
  generatedAt: number;
  workflow: Record<string, unknown>;
};

export type OpenworkCampaignMcpRunResult = {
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
};

export type OpenworkWorkflowRunTimelineStep = {
  step: string;
  at: number;
  status: "pending" | "running" | "ok" | "fail";
  detail?: string;
};

export type OpenworkCampaignWorkflowRunItem = {
  id: string;
  campaignId: string;
  engine: "n8n";
  mode: "mcp-self-heal";
  dryRun: boolean;
  maxRetries: number;
  retriesUsed?: number;
  sessionId: string;
  status: "running" | "passed" | "failed";
  workflowId?: string;
  summary?: string;
  errors: string[];
  fixesApplied: string[];
  timeline: OpenworkWorkflowRunTimelineStep[];
  fixClassification?: "schema_fix" | "connection_fix" | "validation_fix" | "retry" | "timeout" | "auth" | "unknown";
  startedAt: number;
  lastCheckedAt?: number;
  updatedAt: number;
};

export type OpenworkCampaignWorkflowRunSyncResult = {
  ok: boolean;
  campaignId: string;
  runId: string;
  status: "running" | "passed" | "failed";
  lastCheckedAt: number | null;
  summary: string | null;
  errors: string[];
  fixesApplied: string[];
  timeline: OpenworkWorkflowRunTimelineStep[];
  fixClassification: string | null;
  workflowId: string | null;
};

export type OpenworkMcpItem = {
  name: string;
  config: Record<string, unknown>;
  source: "config.project" | "config.global" | "config.remote";
  disabledByTools?: boolean;
};

export type OpenworkOpenCodeRouterTelegramResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  telegram?: {
    configured: boolean;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterSlackResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  slack?: {
    configured: boolean;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterTelegramBotInfo = {
  id: number;
  username?: string;
  name?: string;
};

export type OpenworkOpenCodeRouterTelegramInfo = {
  ok: boolean;
  configured: boolean;
  enabled: boolean;
  bot: OpenworkOpenCodeRouterTelegramBotInfo | null;
};

export type OpenworkOpenCodeRouterTelegramEnabledResult = {
  ok: boolean;
  persisted?: boolean;
  enabled: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
};

export type OpenworkOpenCodeRouterHealthSnapshot = {
  ok: boolean;
  opencode: {
    url: string;
    healthy: boolean;
    version?: string;
  };
  channels: {
    telegram: boolean;
    whatsapp: boolean;
    discord: boolean;
    matrix: boolean;
    email: boolean;
    webhooks: boolean;
    signal: boolean;
    teams: boolean;
    mattermost: boolean;
    googlechat: boolean;
    webex: boolean;
    feishu: boolean;
    zulip: boolean;
    line: boolean;
    viber: boolean;
    facebook: boolean;
    mastodon: boolean;
    bluesky: boolean;
    reddit: boolean;
    linkedin: boolean;
    twitch: boolean;
    irc: boolean;
    xmpp: boolean;
    guilded: boolean;
    revolt: boolean;
    keybase: boolean;
    discourse: boolean;
    gitter: boolean;
    threema: boolean;
    nostr: boolean;
    mumble: boolean;
    nextcloudtalk: boolean;
    rocketchat: boolean;
    ntfy: boolean;
    gotify: boolean;
    pumble: boolean;
    flock: boolean;
    twist: boolean;
    dingtalk: boolean;
    zalo: boolean;
    slack: boolean;
  };
  config: {
    groupsEnabled: boolean;
  };
  activity?: {
    dayStart: number;
    inboundToday: number;
    outboundToday: number;
    lastInboundAt?: number;
    lastOutboundAt?: number;
    lastMessageAt?: number;
  };
  agent?: {
    scope: "workspace";
    path: string;
    loaded: boolean;
    selected?: string;
  };
};

export type OpenworkOpenCodeRouterBindingItem = {
  channel: string;
  identityId: string;
  peerId: string;
  directory: string;
  updatedAt?: number;
};

export type OpenworkOpenCodeRouterBindingsResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterBindingItem[];
};

export type OpenworkOpenCodeRouterBindingUpdateResult = {
  ok: boolean;
};

export type OpenworkOpenCodeRouterSendResult = {
  ok: boolean;
  channel: string;
  identityId?: string;
  directory: string;
  peerId?: string;
  attempted: number;
  sent: number;
  failures?: Array<{ identityId: string; peerId: string; error: string }>;
  reason?: string;
};

export type OpenworkOpenCodeRouterIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
  connected?: boolean;
  qrCode?: string;
  access?: "public" | "private";
  pairingRequired?: boolean;
};

export type OpenworkOpenCodeRouterTelegramIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterSlackIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterWhatsAppIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterDiscordIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterMatrixIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterEmailIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterTelegramIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  telegram?: {
    id: string;
    enabled: boolean;
    access?: "public" | "private";
    pairingRequired?: boolean;
    pairingCode?: string;
    applied?: boolean;
    starting?: boolean;
    error?: string;
    bot?: OpenworkOpenCodeRouterTelegramBotInfo | null;
  };
};

export type OpenworkOpenCodeRouterSlackIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  slack?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterWhatsAppIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  whatsapp?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterDiscordIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  discord?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterMatrixIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  matrix?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterEmailIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  email?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterTelegramIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  telegram?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterSlackIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  slack?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterWhatsAppIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  whatsapp?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterDiscordIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  discord?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterMatrixIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  matrix?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterEmailIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  email?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterWebhooksIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterWebhooksIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  webhooks?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterWebhooksIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  webhooks?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterSignalIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterSignalIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  signal?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterSignalIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  signal?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterTeamsIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterTeamsIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  teams?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterTeamsIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  teams?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterMattermostIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterMattermostIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  mattermost?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterMattermostIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  mattermost?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterGoogleChatIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterGoogleChatIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  googlechat?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterGoogleChatIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  googlechat?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterWebexIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterWebexIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  webex?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterWebexIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  webex?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterFeishuIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterFeishuIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  feishu?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterFeishuIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  feishu?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterZulipIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterZulipIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  zulip?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterZulipIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  zulip?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterLineIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterLineIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  line?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterLineIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  line?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterViberIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterViberIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  viber?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterViberIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  viber?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterFacebookIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterFacebookIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  facebook?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterFacebookIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  facebook?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterMastodonIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterMastodonIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  mastodon?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterMastodonIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  mastodon?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterBlueskyIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterBlueskyIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  bluesky?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterBlueskyIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  bluesky?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterRedditIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterRedditIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  reddit?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterRedditIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  reddit?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterLinkedInIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterLinkedInIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  linkedin?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterLinkedInIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  linkedin?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterTwitchIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterTwitchIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  twitch?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterTwitchIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  twitch?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterIrcIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterIrcIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  irc?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterIrcIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  irc?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterXmppIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterXmppIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  xmpp?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterXmppIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  xmpp?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterGuildedIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterGuildedIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  guilded?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterGuildedIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  guilded?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterRevoltIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterRevoltIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  revolt?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterRevoltIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  revolt?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterKeybaseIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterKeybaseIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  keybase?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterKeybaseIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  keybase?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterDiscourseIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};

export type OpenworkOpenCodeRouterDiscourseIdentityUpsertResult = {
  ok: boolean;
  persisted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  discourse?: {
    id: string;
    enabled: boolean;
    applied?: boolean;
    starting?: boolean;
    error?: string;
  };
};

export type OpenworkOpenCodeRouterDiscourseIdentityDeleteResult = {
  ok: boolean;
  persisted?: boolean;
  deleted?: boolean;
  applied?: boolean;
  applyError?: string;
  applyStatus?: number;
  discourse?: {
    id: string;
    deleted: boolean;
  };
};

export type OpenworkOpenCodeRouterGitterIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};
export type OpenworkOpenCodeRouterGitterIdentityUpsertResult = {
  ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  gitter?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string };
};
export type OpenworkOpenCodeRouterGitterIdentityDeleteResult = {
  ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  gitter?: { id: string; deleted: boolean };
};
export type OpenworkOpenCodeRouterThreemaIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};
export type OpenworkOpenCodeRouterThreemaIdentityUpsertResult = {
  ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  threema?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string };
};
export type OpenworkOpenCodeRouterThreemaIdentityDeleteResult = {
  ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  threema?: { id: string; deleted: boolean };
};
export type OpenworkOpenCodeRouterNostrIdentitiesResult = {
  ok: boolean;
  items: OpenworkOpenCodeRouterIdentityItem[];
};
export type OpenworkOpenCodeRouterNostrIdentityUpsertResult = {
  ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  nostr?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string };
};
export type OpenworkOpenCodeRouterNostrIdentityDeleteResult = {
  ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number;
  nostr?: { id: string; deleted: boolean };
};
export type OpenworkOpenCodeRouterMumbleIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterMumbleIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; mumble?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterMumbleIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; mumble?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterNextcloudTalkIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterNextcloudTalkIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; nextcloudtalk?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterNextcloudTalkIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; nextcloudtalk?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterRocketChatIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterRocketChatIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; rocketchat?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterRocketChatIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; rocketchat?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterNtfyIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterNtfyIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; ntfy?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterNtfyIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; ntfy?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterGotifyIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterGotifyIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; gotify?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterGotifyIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; gotify?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterPumbleIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterPumbleIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; pumble?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterPumbleIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; pumble?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterFlockIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterFlockIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; flock?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterFlockIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; flock?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterTwistIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterTwistIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; twist?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterTwistIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; twist?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterDingTalkIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterDingTalkIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; dingtalk?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterDingTalkIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; dingtalk?: { id: string; deleted: boolean }; };
export type OpenworkOpenCodeRouterZaloIdentitiesResult = { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[]; };
export type OpenworkOpenCodeRouterZaloIdentityUpsertResult = { ok: boolean; persisted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; zalo?: { id: string; enabled: boolean; applied?: boolean; starting?: boolean; error?: string }; };
export type OpenworkOpenCodeRouterZaloIdentityDeleteResult = { ok: boolean; persisted?: boolean; deleted?: boolean; applied?: boolean; applyError?: string; applyStatus?: number; zalo?: { id: string; deleted: boolean }; };

export type OpenworkWorkspaceExport = {
  workspaceId: string;
  exportedAt: number;
  opencode?: Record<string, unknown>;
  openwork?: Record<string, unknown>;
  skills?: Array<{ name: string; description?: string; trigger?: string; content: string }>;
  commands?: Array<{ name: string; description?: string; template?: string }>;
};

export type OpenworkArtifactItem = {
  id: string;
  name?: string;
  path?: string;
  size?: number;
  createdAt?: number;
  updatedAt?: number;
  mime?: string;
};

export type OpenworkArtifactList = {
  items: OpenworkArtifactItem[];
};

export type OpenworkInboxItem = {
  id: string;
  name?: string;
  path?: string;
  size?: number;
  updatedAt?: number;
};

export type OpenworkInboxList = {
  items: OpenworkInboxItem[];
};

export type OpenworkInboxUploadResult = {
  ok: boolean;
  path: string;
  bytes: number;
};

type RawJsonResponse<T> = {
  ok: boolean;
  status: number;
  json: T | null;
};

export type OpenworkActor = {
  type: "remote" | "host";
  clientId?: string;
  tokenHash?: string;
};

export type OpenworkAuditEntry = {
  id: string;
  workspaceId: string;
  actor: OpenworkActor;
  action: string;
  target: string;
  summary: string;
  timestamp: number;
};

export type OpenworkReloadTrigger = {
  type: "skill" | "plugin" | "config" | "mcp" | "agent" | "command";
  name?: string;
  action?: "added" | "removed" | "updated";
  path?: string;
};

export type OpenworkReloadEvent = {
  id: string;
  seq: number;
  workspaceId: string;
  reason: "plugins" | "skills" | "mcp" | "config" | "agents" | "commands";
  trigger?: OpenworkReloadTrigger;
  timestamp: number;
};

export const DEFAULT_OPENWORK_SERVER_PORT = 8787;

/** ARTHA free-tier cloud backend (your server). Override with VITE_ARTHA_CLOUD_URL at build time. */
export const ARTHA_FREE_TIER_SERVER_URL =
  typeof import.meta.env?.VITE_ARTHA_CLOUD_URL === "string" && import.meta.env.VITE_ARTHA_CLOUD_URL.trim()
    ? import.meta.env.VITE_ARTHA_CLOUD_URL.trim().replace(/\/+$/, "")
    : "https://api.artha.ai";

export function getArthaCloudServerUrl(): string {
  return normalizeOpenworkServerUrl(ARTHA_FREE_TIER_SERVER_URL) ?? ARTHA_FREE_TIER_SERVER_URL;
}

const STORAGE_URL_OVERRIDE = "openwork.server.urlOverride";
const STORAGE_PORT_OVERRIDE = "openwork.server.port";
const STORAGE_TOKEN = "openwork.server.token";

export function normalizeOpenworkServerUrl(input: string) {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withProtocol = /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withProtocol.replace(/\/+$/, "");
}

export function parseOpenworkWorkspaceIdFromUrl(input: string) {
  const normalized = normalizeOpenworkServerUrl(input) ?? "";
  if (!normalized) return null;

  try {
    const url = new URL(normalized);
    const segments = url.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1] ?? "";
    const prev = segments[segments.length - 2] ?? "";
    if (prev !== "w" || !last) return null;
    return decodeURIComponent(last);
  } catch {
    const match = normalized.match(/\/w\/([^/?#]+)/);
    if (!match?.[1]) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
}

export function buildOpenworkWorkspaceBaseUrl(hostUrl: string, workspaceId?: string | null) {
  const normalized = normalizeOpenworkServerUrl(hostUrl) ?? "";
  if (!normalized) return null;

  try {
    const url = new URL(normalized);
    const segments = url.pathname.split("/").filter(Boolean);
    const last = segments[segments.length - 1] ?? "";
    const prev = segments[segments.length - 2] ?? "";
    const alreadyMounted = prev === "w" && Boolean(last);
    if (alreadyMounted) {
      return url.toString().replace(/\/+$/, "");
    }

    const id = (workspaceId ?? "").trim();
    if (!id) return url.toString().replace(/\/+$/, "");

    const basePath = url.pathname.replace(/\/+$/, "");
    url.pathname = `${basePath}/w/${encodeURIComponent(id)}`;
    return url.toString().replace(/\/+$/, "");
  } catch {
    const id = (workspaceId ?? "").trim();
    if (!id) return normalized;
    return `${normalized.replace(/\/+$/, "")}/w/${encodeURIComponent(id)}`;
  }
}

export const DEFAULT_OPENWORK_CONNECT_APP_URL = "https://app.openwork.software";

const OPENWORK_INVITE_PARAM_URL = "ow_url";
const OPENWORK_INVITE_PARAM_TOKEN = "ow_token";
const OPENWORK_INVITE_PARAM_STARTUP = "ow_startup";
const OPENWORK_INVITE_PARAM_BUNDLE = "ow_bundle";
const OPENWORK_INVITE_PARAM_BUNDLE_INTENT = "ow_intent";
const OPENWORK_INVITE_PARAM_BUNDLE_SOURCE = "ow_source";
const OPENWORK_INVITE_PARAM_BUNDLE_ORG = "ow_org";
const OPENWORK_INVITE_PARAM_BUNDLE_LABEL = "ow_label";

export type OpenworkConnectInvite = {
  url: string;
  token?: string;
  startup?: "server";
};

export type OpenworkBundleInviteIntent = "new_worker" | "import_current";

export type OpenworkBundleInvite = {
  bundleUrl: string;
  intent: OpenworkBundleInviteIntent;
  source?: string;
  orgId?: string;
  label?: string;
};

function normalizeOpenworkBundleInviteIntent(value: string | null | undefined): OpenworkBundleInviteIntent {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "new_worker" || normalized === "new-worker" || normalized === "newworker") {
    return "new_worker";
  }
  return "import_current";
}

export function buildOpenworkConnectInviteUrl(input: {
  workspaceUrl: string;
  token?: string | null;
  appUrl?: string | null;
  startup?: "server";
}) {
  const workspaceUrl = normalizeOpenworkServerUrl(input.workspaceUrl ?? "") ?? "";
  if (!workspaceUrl) return "";

  // Allow online deployments by preferring VITE_OPENWORK_URL when set in the frontend build.
  const envOpenworkUrl = typeof (import.meta as any).env?.VITE_OPENWORK_URL === "string" ? (import.meta as any).env.VITE_OPENWORK_URL.trim() : null;
  const base = normalizeOpenworkServerUrl(input.appUrl ?? envOpenworkUrl ?? "") ?? (envOpenworkUrl ?? DEFAULT_OPENWORK_CONNECT_APP_URL);

  try {
    const url = new URL(base);
    const search = new URLSearchParams(url.search);
    search.set(OPENWORK_INVITE_PARAM_URL, workspaceUrl);

    const token = input.token?.trim() ?? "";
    if (token) {
      search.set(OPENWORK_INVITE_PARAM_TOKEN, token);
    }

    const startup = input.startup ?? "server";
    search.set(OPENWORK_INVITE_PARAM_STARTUP, startup);

    url.search = search.toString();
    return url.toString();
  } catch {
    const search = new URLSearchParams();
    search.set(OPENWORK_INVITE_PARAM_URL, workspaceUrl);
    const token = input.token?.trim() ?? "";
    if (token) {
      search.set(OPENWORK_INVITE_PARAM_TOKEN, token);
    }
    search.set(OPENWORK_INVITE_PARAM_STARTUP, input.startup ?? "server");
    return `${DEFAULT_OPENWORK_CONNECT_APP_URL}?${search.toString()}`;
  }
}

export function readOpenworkConnectInviteFromSearch(input: string | URLSearchParams) {
  const search =
    typeof input === "string"
      ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input)
      : input;

  const rawUrl = search.get(OPENWORK_INVITE_PARAM_URL)?.trim() ?? "";
  const url = normalizeOpenworkServerUrl(rawUrl);
  if (!url) return null;

  const token = search.get(OPENWORK_INVITE_PARAM_TOKEN)?.trim() ?? "";
  const startupRaw = search.get(OPENWORK_INVITE_PARAM_STARTUP)?.trim() ?? "";
  const startup = startupRaw === "server" ? "server" : undefined;

  return {
    url,
    token: token || undefined,
    startup,
  } satisfies OpenworkConnectInvite;
}

export function buildOpenworkBundleInviteUrl(input: {
  bundleUrl: string;
  appUrl?: string | null;
  intent?: OpenworkBundleInviteIntent;
  source?: string | null;
  orgId?: string | null;
  label?: string | null;
}) {
  const rawBundleUrl = input.bundleUrl?.trim() ?? "";
  if (!rawBundleUrl) return "";

  let bundleUrl: string;
  try {
    bundleUrl = new URL(rawBundleUrl).toString();
  } catch {
    return "";
  }

  const envOpenworkUrl = typeof (import.meta as any).env?.VITE_OPENWORK_URL === "string" ? (import.meta as any).env.VITE_OPENWORK_URL.trim() : null;
  const base = normalizeOpenworkServerUrl(input.appUrl ?? envOpenworkUrl ?? "") ?? (envOpenworkUrl ?? DEFAULT_OPENWORK_CONNECT_APP_URL);

  try {
    const url = new URL(base);
    const search = new URLSearchParams(url.search);
    const intent = normalizeOpenworkBundleInviteIntent(input.intent);
    search.set(OPENWORK_INVITE_PARAM_BUNDLE, bundleUrl);
    search.set(OPENWORK_INVITE_PARAM_BUNDLE_INTENT, intent);

    const source = input.source?.trim() ?? "";
    if (source) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_SOURCE, source);
    }

    const orgId = input.orgId?.trim() ?? "";
    if (orgId) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_ORG, orgId);
    }

    const label = input.label?.trim() ?? "";
    if (label) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_LABEL, label);
    }

    url.search = search.toString();
    return url.toString();
  } catch {
    const search = new URLSearchParams();
    const intent = normalizeOpenworkBundleInviteIntent(input.intent);
    search.set(OPENWORK_INVITE_PARAM_BUNDLE, bundleUrl);
    search.set(OPENWORK_INVITE_PARAM_BUNDLE_INTENT, intent);

    const source = input.source?.trim() ?? "";
    if (source) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_SOURCE, source);
    }

    const orgId = input.orgId?.trim() ?? "";
    if (orgId) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_ORG, orgId);
    }

    const label = input.label?.trim() ?? "";
    if (label) {
      search.set(OPENWORK_INVITE_PARAM_BUNDLE_LABEL, label);
    }

    return `${DEFAULT_OPENWORK_CONNECT_APP_URL}?${search.toString()}`;
  }
}

export function readOpenworkBundleInviteFromSearch(input: string | URLSearchParams) {
  const search =
    typeof input === "string"
      ? new URLSearchParams(input.startsWith("?") ? input.slice(1) : input)
      : input;

  const rawBundleUrl = search.get(OPENWORK_INVITE_PARAM_BUNDLE)?.trim() ?? "";
  if (!rawBundleUrl) return null;

  let bundleUrl: string;
  try {
    const parsed = new URL(rawBundleUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    bundleUrl = parsed.toString();
  } catch {
    return null;
  }

  const intent = normalizeOpenworkBundleInviteIntent(search.get(OPENWORK_INVITE_PARAM_BUNDLE_INTENT));
  const source = search.get(OPENWORK_INVITE_PARAM_BUNDLE_SOURCE)?.trim() ?? "";
  const orgId = search.get(OPENWORK_INVITE_PARAM_BUNDLE_ORG)?.trim() ?? "";
  const label = search.get(OPENWORK_INVITE_PARAM_BUNDLE_LABEL)?.trim() ?? "";

  return {
    bundleUrl,
    intent,
    source: source || undefined,
    orgId: orgId || undefined,
    label: label || undefined,
  } satisfies OpenworkBundleInvite;
}

export function stripOpenworkConnectInviteFromUrl(input: string) {
  try {
    const url = new URL(input);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_URL);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_TOKEN);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_STARTUP);
    return url.toString();
  } catch {
    return input;
  }
}

export function stripOpenworkBundleInviteFromUrl(input: string) {
  try {
    const url = new URL(input);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_BUNDLE);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_BUNDLE_INTENT);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_BUNDLE_SOURCE);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_BUNDLE_ORG);
    url.searchParams.delete(OPENWORK_INVITE_PARAM_BUNDLE_LABEL);
    return url.toString();
  } catch {
    return input;
  }
}

export function readOpenworkServerSettings(): OpenworkServerSettings {
  if (typeof window === "undefined") return {};
  try {
    const urlOverride = normalizeOpenworkServerUrl(
      window.localStorage.getItem(STORAGE_URL_OVERRIDE) ?? "",
    );
    const portRaw = window.localStorage.getItem(STORAGE_PORT_OVERRIDE) ?? "";
    const portOverride = portRaw ? Number(portRaw) : undefined;
    const token = window.localStorage.getItem(STORAGE_TOKEN) ?? undefined;
    return {
      urlOverride: urlOverride ?? undefined,
      portOverride: Number.isNaN(portOverride) ? undefined : portOverride,
      token: token?.trim() || undefined,
    };
  } catch {
    return {};
  }
}

export function writeOpenworkServerSettings(next: OpenworkServerSettings): OpenworkServerSettings {
  if (typeof window === "undefined") return next;
  try {
    const urlOverride = normalizeOpenworkServerUrl(next.urlOverride ?? "");
    const portOverride = typeof next.portOverride === "number" ? next.portOverride : undefined;
    const token = next.token?.trim() || undefined;

    if (urlOverride) {
      window.localStorage.setItem(STORAGE_URL_OVERRIDE, urlOverride);
    } else {
      window.localStorage.removeItem(STORAGE_URL_OVERRIDE);
    }

    if (typeof portOverride === "number" && !Number.isNaN(portOverride)) {
      window.localStorage.setItem(STORAGE_PORT_OVERRIDE, String(portOverride));
    } else {
      window.localStorage.removeItem(STORAGE_PORT_OVERRIDE);
    }

    if (token) {
      window.localStorage.setItem(STORAGE_TOKEN, token);
    } else {
      window.localStorage.removeItem(STORAGE_TOKEN);
    }

    return readOpenworkServerSettings();
  } catch {
    return next;
  }
}

export function hydrateOpenworkServerSettingsFromEnv() {
  if (typeof window === "undefined") return;

  const envUrl = typeof import.meta.env?.VITE_OPENWORK_URL === "string"
    ? import.meta.env.VITE_OPENWORK_URL.trim()
    : "";
  const envPort = typeof import.meta.env?.VITE_OPENWORK_PORT === "string"
    ? import.meta.env.VITE_OPENWORK_PORT.trim()
    : "";
  const envToken = typeof import.meta.env?.VITE_OPENWORK_TOKEN === "string"
    ? import.meta.env.VITE_OPENWORK_TOKEN.trim()
    : "";

  if (!envUrl && !envPort && !envToken) return;

  try {
    const current = readOpenworkServerSettings();
    const next: OpenworkServerSettings = { ...current };
    let changed = false;

    if (!current.urlOverride && envUrl) {
      next.urlOverride = normalizeOpenworkServerUrl(envUrl) ?? undefined;
      changed = true;
    }

    if (!current.portOverride && envPort) {
      const parsed = Number(envPort);
      if (Number.isFinite(parsed) && parsed > 0) {
        next.portOverride = parsed;
        changed = true;
      }
    }

    if (!current.token && envToken) {
      next.token = envToken;
      changed = true;
    }

    if (changed) {
      writeOpenworkServerSettings(next);
    }
  } catch {
    // ignore
  }
}

export function clearOpenworkServerSettings() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_URL_OVERRIDE);
    window.localStorage.removeItem(STORAGE_PORT_OVERRIDE);
    window.localStorage.removeItem(STORAGE_TOKEN);
  } catch {
    // ignore
  }
}

export function deriveOpenworkServerUrl(
  opencodeBaseUrl: string,
  settings?: OpenworkServerSettings,
) {
  const override = settings?.urlOverride?.trim();
  if (override) {
    return normalizeOpenworkServerUrl(override);
  }

  const base = opencodeBaseUrl.trim();
  if (!base) return null;
  try {
    const url = new URL(base);
    const port = settings?.portOverride ?? DEFAULT_OPENWORK_SERVER_PORT;
    url.port = String(port);
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return url.origin;
  } catch {
    return null;
  }
}

export class OpenworkServerError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function buildHeaders(
  token?: string,
  hostToken?: string,
  extra?: Record<string, string>,
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (hostToken) {
    headers["X-OpenWork-Host-Token"] = hostToken;
  }
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

function buildAuthHeaders(token?: string, hostToken?: string, extra?: Record<string, string>) {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (hostToken) {
    headers["X-OpenWork-Host-Token"] = hostToken;
  }
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}

// Use Tauri's fetch when running in the desktop app to avoid CORS issues
const resolveFetch = () => (isTauriRuntime() ? tauriFetch : globalThis.fetch);

const DEFAULT_OPENWORK_SERVER_TIMEOUT_MS = 10_000;

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return fetchImpl(url, init);
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const signal = controller?.signal;
  const initWithSignal = signal && !init.signal ? { ...init, signal } : init;

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // ignore
      }
      reject(new Error("Request timed out."));
    }, timeoutMs);
  });

  try {
    return await Promise.race([fetchImpl(url, initWithSignal), timeoutPromise]);
  } catch (error) {
    const name = (error && typeof error === "object" && "name" in error ? (error as any).name : "") as string;
    if (name === "AbortError") {
      throw new Error("Request timed out.");
    }
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; hostToken?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const url = `${baseUrl}${path}`;
  const fetchImpl = resolveFetch();
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      method: options.method ?? "GET",
      headers: buildHeaders(options.token, options.hostToken),
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    options.timeoutMs ?? DEFAULT_OPENWORK_SERVER_TIMEOUT_MS,
  );

  const text = await response.text();
  const json = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const code = typeof json?.code === "string" ? json.code : "request_failed";
    const message = typeof json?.message === "string" ? json.message : response.statusText;
    throw new OpenworkServerError(response.status, code, message, json?.details);
  }

  return json as T;
}

async function requestJsonRaw<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; hostToken?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<RawJsonResponse<T>> {
  const url = `${baseUrl}${path}`;
  const fetchImpl = resolveFetch();
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      method: options.method ?? "GET",
      headers: buildHeaders(options.token, options.hostToken),
      body: options.body ? JSON.stringify(options.body) : undefined,
    },
    options.timeoutMs ?? DEFAULT_OPENWORK_SERVER_TIMEOUT_MS,
  );

  const text = await response.text();
  let json: T | null = null;
  try {
    json = text ? (JSON.parse(text) as T) : null;
  } catch {
    json = null;
  }

  return { ok: response.ok, status: response.status, json };
}

async function requestMultipartRaw(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; hostToken?: string; body?: FormData; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; text: string }>{
  const url = `${baseUrl}${path}`;
  const fetchImpl = resolveFetch();
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      method: options.method ?? "POST",
      headers: buildAuthHeaders(options.token, options.hostToken),
      body: options.body,
    },
    options.timeoutMs ?? DEFAULT_OPENWORK_SERVER_TIMEOUT_MS,
  );
  const text = await response.text();
  return { ok: response.ok, status: response.status, text };
}

async function requestBinary(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; hostToken?: string; timeoutMs?: number } = {},
): Promise<{ data: ArrayBuffer; contentType: string | null; filename: string | null }>{
  const url = `${baseUrl}${path}`;
  const fetchImpl = resolveFetch();
  const response = await fetchWithTimeout(
    fetchImpl,
    url,
    {
      method: options.method ?? "GET",
      headers: buildAuthHeaders(options.token, options.hostToken),
    },
    options.timeoutMs ?? DEFAULT_OPENWORK_SERVER_TIMEOUT_MS,
  );

  if (!response.ok) {
    const text = await response.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    const code = typeof json?.code === "string" ? json.code : "request_failed";
    const message = typeof json?.message === "string" ? json.message : response.statusText;
    throw new OpenworkServerError(response.status, code, message, json?.details);
  }

  const contentType = response.headers.get("content-type");
  const disposition = response.headers.get("content-disposition") ?? "";
  const filenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const filenameRaw = filenameMatch?.[1] ?? filenameMatch?.[2] ?? null;
  const filename = filenameRaw ? decodeURIComponent(filenameRaw) : null;
  const data = await response.arrayBuffer();
  return { data, contentType, filename };
}

export function createOpenworkServerClient(options: { baseUrl: string; token?: string; hostToken?: string }) {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const token = options.token;
  const hostToken = options.hostToken;

  const timeouts = {
    health: 3_000,
    capabilities: 6_000,
    listWorkspaces: 8_000,
    activateWorkspace: 10_000,
    deleteWorkspace: 10_000,
    deleteSession: 12_000,
    status: 6_000,
    config: 10_000,
    opencodeRouter: 10_000,
    workspaceExport: 30_000,
    workspaceImport: 30_000,
    binary: 60_000,
  };

  return {
    baseUrl,
    token,
    health: () =>
      requestJson<{ ok: boolean; version: string; uptimeMs: number }>(baseUrl, "/health", { token, hostToken, timeoutMs: timeouts.health }),
    runtimeVersions: () =>
      requestJson<OpenworkRuntimeSnapshot>(baseUrl, "/runtime/versions", { token, hostToken, timeoutMs: timeouts.status }),
    status: () => requestJson<OpenworkServerDiagnostics>(baseUrl, "/status", { token, hostToken, timeoutMs: timeouts.status }),
    capabilities: () => requestJson<OpenworkServerCapabilities>(baseUrl, "/capabilities", { token, hostToken, timeoutMs: timeouts.capabilities }),
    opencodeRouterHealth: () =>
      requestJsonRaw<OpenworkOpenCodeRouterHealthSnapshot>(baseUrl, "/opencode-router/health", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterBindings: (filters?: { channel?: string; identityId?: string }) => {
      const search = new URLSearchParams();
      if (filters?.channel?.trim()) search.set("channel", filters.channel.trim());
      if (filters?.identityId?.trim()) search.set("identityId", filters.identityId.trim());
      const suffix = search.toString();
      const path = suffix ? `/opencode-router/bindings?${suffix}` : "/opencode-router/bindings";
      return requestJsonRaw<OpenworkOpenCodeRouterBindingsResult>(baseUrl, path, { token, hostToken, timeoutMs: timeouts.opencodeRouter });
    },
    opencodeRouterTelegramIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterTelegramIdentitiesResult>(baseUrl, "/opencode-router/identities/telegram", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterSlackIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterSlackIdentitiesResult>(baseUrl, "/opencode-router/identities/slack", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterWhatsAppIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterWhatsAppIdentitiesResult>(baseUrl, "/opencode-router/identities/whatsapp", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterDiscordIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterDiscordIdentitiesResult>(baseUrl, "/opencode-router/identities/discord", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterMatrixIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterMatrixIdentitiesResult>(baseUrl, "/opencode-router/identities/matrix", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterEmailIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterEmailIdentitiesResult>(baseUrl, "/opencode-router/identities/email", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterWebhooksIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterWebhooksIdentitiesResult>(baseUrl, "/opencode-router/identities/webhooks", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterSignalIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterSignalIdentitiesResult>(baseUrl, "/opencode-router/identities/signal", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterTeamsIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterTeamsIdentitiesResult>(baseUrl, "/opencode-router/identities/teams", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterMattermostIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterMattermostIdentitiesResult>(baseUrl, "/opencode-router/identities/mattermost", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterGoogleChatIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterGoogleChatIdentitiesResult>(baseUrl, "/opencode-router/identities/googlechat", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterWebexIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterWebexIdentitiesResult>(baseUrl, "/opencode-router/identities/webex", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterFeishuIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterFeishuIdentitiesResult>(baseUrl, "/opencode-router/identities/feishu", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterZulipIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterZulipIdentitiesResult>(baseUrl, "/opencode-router/identities/zulip", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterLineIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterLineIdentitiesResult>(baseUrl, "/opencode-router/identities/line", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterViberIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterViberIdentitiesResult>(baseUrl, "/opencode-router/identities/viber", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterFacebookIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterFacebookIdentitiesResult>(baseUrl, "/opencode-router/identities/facebook", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterMastodonIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterMastodonIdentitiesResult>(baseUrl, "/opencode-router/identities/mastodon", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterBlueskyIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterBlueskyIdentitiesResult>(baseUrl, "/opencode-router/identities/bluesky", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterRedditIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterRedditIdentitiesResult>(baseUrl, "/opencode-router/identities/reddit", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterLinkedInIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterLinkedInIdentitiesResult>(baseUrl, "/opencode-router/identities/linkedin", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterTwitchIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterTwitchIdentitiesResult>(baseUrl, "/opencode-router/identities/twitch", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterIrcIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterIrcIdentitiesResult>(baseUrl, "/opencode-router/identities/irc", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterXmppIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterXmppIdentitiesResult>(baseUrl, "/opencode-router/identities/xmpp", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterGuildedIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterGuildedIdentitiesResult>(baseUrl, "/opencode-router/identities/guilded", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterRevoltIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterRevoltIdentitiesResult>(baseUrl, "/opencode-router/identities/revolt", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterKeybaseIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterKeybaseIdentitiesResult>(baseUrl, "/opencode-router/identities/keybase", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterDiscourseIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterDiscourseIdentitiesResult>(baseUrl, "/opencode-router/identities/discourse", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterGitterIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterGitterIdentitiesResult>(baseUrl, "/opencode-router/identities/gitter", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterThreemaIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterThreemaIdentitiesResult>(baseUrl, "/opencode-router/identities/threema", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterNostrIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterNostrIdentitiesResult>(baseUrl, "/opencode-router/identities/nostr", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterMumbleIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterMumbleIdentitiesResult>(baseUrl, "/opencode-router/identities/mumble", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterNextcloudTalkIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterNextcloudTalkIdentitiesResult>(baseUrl, "/opencode-router/identities/nextcloudtalk", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterRocketChatIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterRocketChatIdentitiesResult>(baseUrl, "/opencode-router/identities/rocketchat", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterNtfyIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterNtfyIdentitiesResult>(baseUrl, "/opencode-router/identities/ntfy", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterGotifyIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterGotifyIdentitiesResult>(baseUrl, "/opencode-router/identities/gotify", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterPumbleIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterPumbleIdentitiesResult>(baseUrl, "/opencode-router/identities/pumble", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterFlockIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterFlockIdentitiesResult>(baseUrl, "/opencode-router/identities/flock", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterTwistIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterTwistIdentitiesResult>(baseUrl, "/opencode-router/identities/twist", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterDingTalkIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterDingTalkIdentitiesResult>(baseUrl, "/opencode-router/identities/dingtalk", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    opencodeRouterZaloIdentities: () =>
      requestJsonRaw<OpenworkOpenCodeRouterZaloIdentitiesResult>(baseUrl, "/opencode-router/identities/zalo", { token, hostToken, timeoutMs: timeouts.opencodeRouter }),
    listWorkspaces: () => requestJson<OpenworkWorkspaceList>(baseUrl, "/workspaces", { token, hostToken, timeoutMs: timeouts.listWorkspaces }),
    activateWorkspace: (workspaceId: string) =>
      requestJson<{ activeId: string; workspace: OpenworkWorkspaceInfo }>(
        baseUrl,
        `/workspaces/${encodeURIComponent(workspaceId)}/activate`,
        { token, hostToken, method: "POST", timeoutMs: timeouts.activateWorkspace },
      ),
    deleteWorkspace: (workspaceId: string) =>
      requestJson<{ ok: boolean; deleted: boolean; persisted: boolean; activeId: string | null; items: OpenworkWorkspaceInfo[] }>(
        baseUrl,
        `/workspaces/${encodeURIComponent(workspaceId)}`,
        { token, hostToken, method: "DELETE", timeoutMs: timeouts.deleteWorkspace },
      ),
    deleteSession: (workspaceId: string, sessionId: string) =>
      requestJson<{ ok: boolean }>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`,
        { token, hostToken, method: "DELETE", timeoutMs: timeouts.deleteSession },
      ),
    exportWorkspace: (workspaceId: string) =>
      requestJson<OpenworkWorkspaceExport>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/export`, {
        token,
        hostToken,
        timeoutMs: timeouts.workspaceExport,
      }),
    importWorkspace: (workspaceId: string, payload: Record<string, unknown>) =>
      requestJson<{ ok: boolean }>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/import`, {
        token,
        hostToken,
        method: "POST",
        body: payload,
        timeoutMs: timeouts.workspaceImport,
      }),
    getConfig: (workspaceId: string) =>
      requestJson<{ opencode: Record<string, unknown>; openwork: Record<string, unknown>; updatedAt?: number | null }>(
        baseUrl,
        `/workspace/${workspaceId}/config`,
        { token, hostToken, timeoutMs: timeouts.config },
      ),
    setOpenCodeRouterTelegramToken: (
      workspaceId: string,
      tokenValue: string,
      healthPort?: number | null,
    ) =>
      requestJson<OpenworkOpenCodeRouterTelegramResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/telegram-token`,
        {
          token,
          hostToken,
          method: "POST",
          body: { token: tokenValue, healthPort },
          timeoutMs: timeouts.opencodeRouter,
        },
      ),
    setOpenCodeRouterSlackTokens: (
      workspaceId: string,
      botToken: string,
      appToken: string,
      healthPort?: number | null,
    ) =>
      requestJson<OpenworkOpenCodeRouterSlackResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/slack-tokens`,
        {
          token,
          hostToken,
          method: "POST",
          body: { botToken, appToken, healthPort },
          timeoutMs: timeouts.opencodeRouter,
        },
      ),
    getOpenCodeRouterTelegram: (workspaceId: string) =>
      requestJson<OpenworkOpenCodeRouterTelegramInfo>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/telegram`,
        { token, hostToken, timeoutMs: timeouts.opencodeRouter },
      ),
    getOpenCodeRouterTelegramIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTelegramIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/telegram${query}`,
        { token, hostToken, timeoutMs: timeouts.opencodeRouter },
      );
    },
    upsertOpenCodeRouterTelegramIdentity: (
      workspaceId: string,
      input: { id?: string; token: string; enabled?: boolean; access?: "public" | "private"; pairingCode?: string },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterTelegramIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/telegram`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            token: input.token,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            ...(input.access ? { access: input.access } : {}),
            ...(input.pairingCode?.trim() ? { pairingCode: input.pairingCode.trim() } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterTelegramIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTelegramIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/telegram/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    getOpenCodeRouterSlackIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterSlackIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/slack${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterWhatsAppIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWhatsAppIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/whatsapp${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterDiscordIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDiscordIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discord${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterMatrixIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMatrixIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/matrix${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterEmailIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterEmailIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/email${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterWebhooksIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWebhooksIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webhooks${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterSignalIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterSignalIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/signal${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterTeamsIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTeamsIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/teams${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterMattermostIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMattermostIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mattermost${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterGoogleChatIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGoogleChatIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/googlechat${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterWebexIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWebexIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webex${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterFeishuIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFeishuIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/feishu${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterZulipIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterZulipIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zulip${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterLineIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterLineIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/line${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterViberIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterViberIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/viber${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterFacebookIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFacebookIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/facebook${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterMastodonIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMastodonIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mastodon${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterBlueskyIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterBlueskyIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/bluesky${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterRedditIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRedditIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/reddit${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterLinkedInIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterLinkedInIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/linkedin${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterTwitchIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTwitchIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twitch${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterIrcIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterIrcIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/irc${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterXmppIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterXmppIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/xmpp${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterGuildedIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGuildedIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/guilded${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterRevoltIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRevoltIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/revolt${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterKeybaseIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterKeybaseIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/keybase${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterDiscourseIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDiscourseIdentitiesResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discourse${query}`,
        { token, hostToken },
      );
    },
    getOpenCodeRouterGitterIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGitterIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gitter${query}`, { token, hostToken });
    },
    getOpenCodeRouterThreemaIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterThreemaIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/threema${query}`, { token, hostToken });
    },
    getOpenCodeRouterNostrIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNostrIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nostr${query}`, { token, hostToken });
    },
    getOpenCodeRouterMumbleIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMumbleIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mumble${query}`, { token, hostToken });
    },
    getOpenCodeRouterNextcloudTalkIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNextcloudTalkIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nextcloudtalk${query}`, { token, hostToken });
    },
    getOpenCodeRouterRocketChatIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRocketChatIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/rocketchat${query}`, { token, hostToken });
    },
    getOpenCodeRouterNtfyIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNtfyIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/ntfy${query}`, { token, hostToken });
    },
    getOpenCodeRouterGotifyIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGotifyIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gotify${query}`, { token, hostToken });
    },
    getOpenCodeRouterPumbleIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterPumbleIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/pumble${query}`, { token, hostToken });
    },
    getOpenCodeRouterFlockIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFlockIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/flock${query}`, { token, hostToken });
    },
    getOpenCodeRouterTwistIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTwistIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twist${query}`, { token, hostToken });
    },
    getOpenCodeRouterDingTalkIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDingTalkIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/dingtalk${query}`, { token, hostToken });
    },
    getOpenCodeRouterZaloIdentities: (workspaceId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterZaloIdentitiesResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zalo${query}`, { token, hostToken });
    },
    upsertOpenCodeRouterWhatsAppIdentity: (
      workspaceId: string,
      input: { id?: string; enabled?: boolean; authDir?: string },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterWhatsAppIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/whatsapp`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            ...(input.authDir?.trim() ? { authDir: input.authDir.trim() } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterWhatsAppIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWhatsAppIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/whatsapp/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterDiscordIdentity: (
      workspaceId: string,
      input: { id?: string; token: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterDiscordIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discord`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            token: input.token,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterDiscordIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDiscordIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discord/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterMatrixIdentity: (
      workspaceId: string,
      input: { id?: string; homeserverUrl: string; accessToken: string; userId?: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterMatrixIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/matrix`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            homeserverUrl: input.homeserverUrl,
            accessToken: input.accessToken,
            ...(input.userId?.trim() ? { userId: input.userId.trim() } : {}),
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterMatrixIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMatrixIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/matrix/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterEmailIdentity: (
      workspaceId: string,
      input: {
        id?: string;
        smtpHost: string;
        smtpPort: number;
        smtpSecure?: boolean;
        smtpUser: string;
        smtpPass: string;
        fromAddress: string;
        imapHost?: string;
        imapPort?: number;
        imapSecure?: boolean;
        imapUser?: string;
        imapPass?: string;
        enabled?: boolean;
      },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterEmailIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/email`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            smtpHost: input.smtpHost,
            smtpPort: input.smtpPort,
            smtpSecure: input.smtpSecure === true,
            smtpUser: input.smtpUser,
            smtpPass: input.smtpPass,
            fromAddress: input.fromAddress,
            ...(input.imapHost?.trim() ? { imapHost: input.imapHost.trim() } : {}),
            ...(typeof input.imapPort === "number" ? { imapPort: input.imapPort } : {}),
            ...(typeof input.imapSecure === "boolean" ? { imapSecure: input.imapSecure } : {}),
            ...(input.imapUser?.trim() ? { imapUser: input.imapUser.trim() } : {}),
            ...(input.imapPass?.trim() ? { imapPass: input.imapPass.trim() } : {}),
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterEmailIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterEmailIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/email/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterWebhooksIdentity: (
      workspaceId: string,
      input: { id?: string; endpointUrl: string; authHeader?: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterWebhooksIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webhooks`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            endpointUrl: input.endpointUrl,
            ...(input.authHeader?.trim() ? { authHeader: input.authHeader.trim() } : {}),
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterWebhooksIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWebhooksIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webhooks/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterSignalIdentity: (
      workspaceId: string,
      input: { id?: string; endpointUrl: string; number: string; authToken?: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterSignalIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/signal`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            endpointUrl: input.endpointUrl,
            number: input.number,
            ...(input.authToken?.trim() ? { authToken: input.authToken.trim() } : {}),
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterSignalIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterSignalIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/signal/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterTeamsIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterTeamsIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/teams`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterTeamsIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTeamsIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/teams/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterMattermostIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterMattermostIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mattermost`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterMattermostIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMattermostIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mattermost/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterGoogleChatIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterGoogleChatIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/googlechat`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterGoogleChatIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGoogleChatIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/googlechat/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterWebexIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterWebexIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webex`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterWebexIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterWebexIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/webex/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterFeishuIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterFeishuIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/feishu`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterFeishuIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFeishuIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/feishu/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterZulipIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterZulipIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zulip`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterZulipIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterZulipIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zulip/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterLineIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterLineIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/line`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterLineIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterLineIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/line/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterViberIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterViberIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/viber`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterViberIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterViberIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/viber/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterFacebookIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterFacebookIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/facebook`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterFacebookIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFacebookIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/facebook/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterMastodonIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterMastodonIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mastodon`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterMastodonIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMastodonIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mastodon/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterBlueskyIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterBlueskyIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/bluesky`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterBlueskyIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterBlueskyIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/bluesky/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterRedditIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterRedditIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/reddit`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterRedditIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRedditIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/reddit/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterLinkedInIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterLinkedInIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/linkedin`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterLinkedInIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterLinkedInIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/linkedin/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterTwitchIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterTwitchIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twitch`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            webhookUrl: input.webhookUrl,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterTwitchIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTwitchIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twitch/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterIrcIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterIrcIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/irc`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterIrcIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterIrcIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/irc/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterXmppIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterXmppIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/xmpp`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterXmppIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterXmppIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/xmpp/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterGuildedIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterGuildedIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/guilded`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterGuildedIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGuildedIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/guilded/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterRevoltIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterRevoltIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/revolt`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterRevoltIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRevoltIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/revolt/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterKeybaseIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterKeybaseIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/keybase`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterKeybaseIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterKeybaseIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/keybase/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterDiscourseIdentity: (
      workspaceId: string,
      input: { id?: string; webhookUrl: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterDiscourseIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discourse`,
        { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } },
      ),
    deleteOpenCodeRouterDiscourseIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDiscourseIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/discourse/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    upsertOpenCodeRouterGitterIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterGitterIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gitter`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterGitterIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGitterIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gitter/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterThreemaIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterThreemaIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/threema`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterThreemaIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterThreemaIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/threema/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterNostrIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterNostrIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nostr`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterNostrIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNostrIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nostr/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterMumbleIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterMumbleIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mumble`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterMumbleIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterMumbleIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/mumble/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterNextcloudTalkIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterNextcloudTalkIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nextcloudtalk`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterNextcloudTalkIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNextcloudTalkIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/nextcloudtalk/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterRocketChatIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterRocketChatIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/rocketchat`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterRocketChatIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterRocketChatIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/rocketchat/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterNtfyIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterNtfyIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/ntfy`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterNtfyIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterNtfyIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/ntfy/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterGotifyIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterGotifyIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gotify`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterGotifyIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterGotifyIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/gotify/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterPumbleIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterPumbleIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/pumble`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterPumbleIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterPumbleIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/pumble/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterFlockIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterFlockIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/flock`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterFlockIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterFlockIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/flock/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterTwistIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterTwistIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twist`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterTwistIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterTwistIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/twist/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterDingTalkIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterDingTalkIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/dingtalk`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterDingTalkIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterDingTalkIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/dingtalk/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterZaloIdentity: (workspaceId: string, input: { id?: string; webhookUrl: string; enabled?: boolean }, options?: { healthPort?: number | null }) =>
      requestJson<OpenworkOpenCodeRouterZaloIdentityUpsertResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zalo`, { token, hostToken, method: "POST", body: { ...(input.id?.trim() ? { id: input.id.trim() } : {}), webhookUrl: input.webhookUrl, ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}), healthPort: options?.healthPort ?? null } }),
    deleteOpenCodeRouterZaloIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterZaloIdentityDeleteResult>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/zalo/${encodeURIComponent(identityId)}${query}`, { token, hostToken, method: "DELETE" });
    },
    upsertOpenCodeRouterSlackIdentity: (
      workspaceId: string,
      input: { id?: string; botToken: string; appToken: string; enabled?: boolean },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterSlackIdentityUpsertResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/slack`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(input.id?.trim() ? { id: input.id.trim() } : {}),
            botToken: input.botToken,
            appToken: input.appToken,
            ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    deleteOpenCodeRouterSlackIdentity: (workspaceId: string, identityId: string, options?: { healthPort?: number | null }) => {
      const query = typeof options?.healthPort === "number" ? `?healthPort=${encodeURIComponent(String(options.healthPort))}` : "";
      return requestJson<OpenworkOpenCodeRouterSlackIdentityDeleteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/identities/slack/${encodeURIComponent(identityId)}${query}`,
        { token, hostToken, method: "DELETE" },
      );
    },
    getOpenCodeRouterBindings: (
      workspaceId: string,
      filters?: { channel?: string; identityId?: string; healthPort?: number | null },
    ) => {
      const search = new URLSearchParams();
      if (filters?.channel?.trim()) search.set("channel", filters.channel.trim());
      if (filters?.identityId?.trim()) search.set("identityId", filters.identityId.trim());
      if (typeof filters?.healthPort === "number") search.set("healthPort", String(filters.healthPort));
      const suffix = search.toString();
      return requestJson<OpenworkOpenCodeRouterBindingsResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/bindings${suffix ? `?${suffix}` : ""}`,
        { token, hostToken },
      );
    },
    setOpenCodeRouterBinding: (
      workspaceId: string,
      input: { channel: string; identityId?: string; peerId: string; directory?: string },
      options?: { healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterBindingUpdateResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/bindings`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            channel: input.channel,
            ...(input.identityId?.trim() ? { identityId: input.identityId.trim() } : {}),
            peerId: input.peerId,
            ...(input.directory?.trim() ? { directory: input.directory.trim() } : {}),
            healthPort: options?.healthPort ?? null,
          },
        },
      ),
    sendOpenCodeRouterMessage: (
      workspaceId: string,
      input: {
        channel: "telegram" | "whatsapp" | "discord" | "matrix" | "email" | "webhooks" | "signal" | "teams" | "mattermost" | "googlechat" | "webex" | "feishu" | "zulip" | "line" | "viber" | "facebook" | "mastodon" | "bluesky" | "reddit" | "linkedin" | "twitch" | "irc" | "xmpp" | "guilded" | "revolt" | "keybase" | "discourse" | "gitter" | "threema" | "nostr" | "mumble" | "nextcloudtalk" | "rocketchat" | "ntfy" | "gotify" | "pumble" | "flock" | "twist" | "dingtalk" | "zalo" | "slack";
        text: string;
        identityId?: string;
        directory?: string;
        peerId?: string;
        autoBind?: boolean;
      },
      options?: { healthPort?: number | null },
    ) => {
      const payload = {
        channel: input.channel,
        text: input.text,
        ...(input.identityId?.trim() ? { identityId: input.identityId.trim() } : {}),
        ...(input.directory?.trim() ? { directory: input.directory.trim() } : {}),
        ...(input.peerId?.trim() ? { peerId: input.peerId.trim() } : {}),
        ...(input.autoBind === true ? { autoBind: true } : {}),
        healthPort: options?.healthPort ?? null,
      };

      const primaryPath = `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/send`;
      const mountedWorkspaceId = parseOpenworkWorkspaceIdFromUrl(baseUrl);
      const fallbackPath =
        mountedWorkspaceId && mountedWorkspaceId === workspaceId
          ? `/opencode-router/send`
          : `/w/${encodeURIComponent(workspaceId)}/opencode-router/send`;

      return requestJson<OpenworkOpenCodeRouterSendResult>(baseUrl, primaryPath, {
        token,
        hostToken,
        method: "POST",
        body: payload,
        timeoutMs: timeouts.opencodeRouter,
      }).catch(async (error) => {
        if (!(error instanceof OpenworkServerError) || error.status !== 404) {
          throw error;
        }
        return requestJson<OpenworkOpenCodeRouterSendResult>(baseUrl, fallbackPath, {
          token,
          hostToken,
          method: "POST",
          body: payload,
          timeoutMs: timeouts.opencodeRouter,
        });
      });
    },
    setOpenCodeRouterTelegramEnabled: (
      workspaceId: string,
      enabled: boolean,
      options?: { clearToken?: boolean; healthPort?: number | null },
    ) =>
      requestJson<OpenworkOpenCodeRouterTelegramEnabledResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/opencode-router/telegram-enabled`,
        {
          token,
          hostToken,
          method: "POST",
          body: { enabled, clearToken: options?.clearToken ?? false, healthPort: options?.healthPort ?? null },
        },
      ),
    patchConfig: (workspaceId: string, payload: { opencode?: Record<string, unknown>; openwork?: Record<string, unknown> }) =>
      requestJson<{ updatedAt?: number | null }>(baseUrl, `/workspace/${workspaceId}/config`, {
        token,
        hostToken,
        method: "PATCH",
        body: payload,
      }),
    listReloadEvents: (workspaceId: string, options?: { since?: number }) => {
      const query = typeof options?.since === "number" ? `?since=${options.since}` : "";
      return requestJson<{ items: OpenworkReloadEvent[]; cursor?: number }>(
        baseUrl,
        `/workspace/${workspaceId}/events${query}`,
        { token, hostToken },
      );
    },
    reloadEngine: (workspaceId: string) =>
      requestJson<{ ok: boolean; reloadedAt?: number }>(baseUrl, `/workspace/${workspaceId}/engine/reload`, {
        token,
        hostToken,
        method: "POST",
      }),
    listPlugins: (workspaceId: string, options?: { includeGlobal?: boolean }) => {
      const query = options?.includeGlobal ? "?includeGlobal=true" : "";
      return requestJson<{ items: OpenworkPluginItem[]; loadOrder: string[] }>(
        baseUrl,
        `/workspace/${workspaceId}/plugins${query}`,
        { token, hostToken },
      );
    },
    addPlugin: (workspaceId: string, spec: string) =>
      requestJson<{ items: OpenworkPluginItem[]; loadOrder: string[] }>(
        baseUrl,
        `/workspace/${workspaceId}/plugins`,
        { token, hostToken, method: "POST", body: { spec } },
      ),
    removePlugin: (workspaceId: string, name: string) =>
      requestJson<{ items: OpenworkPluginItem[]; loadOrder: string[] }>(
        baseUrl,
        `/workspace/${workspaceId}/plugins/${encodeURIComponent(name)}`,
        { token, hostToken, method: "DELETE" },
      ),
    listSkills: (workspaceId: string, options?: { includeGlobal?: boolean }) => {
      const query = options?.includeGlobal ? "?includeGlobal=true" : "";
      return requestJson<{ items: OpenworkSkillItem[] }>(
        baseUrl,
        `/workspace/${workspaceId}/skills${query}`,
        { token, hostToken },
      );
    },
    listHubSkills: () =>
      requestJson<{ items: OpenworkHubSkillItem[] }>(baseUrl, `/hub/skills`, {
        token,
        hostToken,
      }),
    installHubSkill: (
      workspaceId: string,
      name: string,
      options?: { overwrite?: boolean; repo?: { owner?: string; repo?: string; ref?: string } },
    ) =>
      requestJson<{ ok: boolean; name: string; path: string; action: "added" | "updated"; written: number; skipped: number }>(
        baseUrl,
        `/workspace/${workspaceId}/skills/hub/${encodeURIComponent(name)}`,
        {
          token,
          hostToken,
          method: "POST",
          body: {
            ...(options?.overwrite ? { overwrite: true } : {}),
            ...(options?.repo ? { repo: options.repo } : {}),
          },
        },
      ),
    previewSkillLink: (workspaceId: string, url: string) =>
      requestJson<OpenworkSkillLinkPreview>(
        baseUrl,
        `/workspace/${workspaceId}/skills/import-link/preview`,
        {
          token,
          hostToken,
          method: "POST",
          body: { url },
        },
      ),
    importSkillsFromLink: (
      workspaceId: string,
      payload: { url: string; mode?: "overwrite" | "keep-both"; names?: string[] },
    ) =>
      requestJson<OpenworkSkillLinkImportResult>(
        baseUrl,
        `/workspace/${workspaceId}/skills/import-link`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload,
        },
      ),
    getSkill: (workspaceId: string, name: string, options?: { includeGlobal?: boolean }) => {
      const query = options?.includeGlobal ? "?includeGlobal=true" : "";
      return requestJson<OpenworkSkillContent>(
        baseUrl,
        `/workspace/${workspaceId}/skills/${encodeURIComponent(name)}${query}`,
        { token, hostToken },
      );
    },
    upsertSkill: (workspaceId: string, payload: { name: string; content: string; description?: string }) =>
      requestJson<OpenworkSkillItem>(baseUrl, `/workspace/${workspaceId}/skills`, {
        token,
        hostToken,
        method: "POST",
        body: payload,
      }),
    listMcp: (workspaceId: string) =>
      requestJson<{ items: OpenworkMcpItem[] }>(baseUrl, `/workspace/${workspaceId}/mcp`, { token, hostToken }),
    addMcp: (workspaceId: string, payload: { name: string; config: Record<string, unknown> }) =>
      requestJson<{ items: OpenworkMcpItem[] }>(baseUrl, `/workspace/${workspaceId}/mcp`, {
        token,
        hostToken,
        method: "POST",
        body: payload,
      }),
    removeMcp: (workspaceId: string, name: string) =>
      requestJson<{ items: OpenworkMcpItem[] }>(baseUrl, `/workspace/${workspaceId}/mcp/${encodeURIComponent(name)}`, {
        token,
        hostToken,
        method: "DELETE",
      }),

    logoutMcpAuth: (workspaceId: string, name: string) =>
      requestJson<{ ok: true }>(baseUrl, `/workspace/${workspaceId}/mcp/${encodeURIComponent(name)}/auth`, {
        token,
        hostToken,
        method: "DELETE",
      }),

    listCommands: (workspaceId: string, scope: "workspace" | "global" = "workspace") =>
      requestJson<{ items: OpenworkCommandItem[] }>(
        baseUrl,
        `/workspace/${workspaceId}/commands?scope=${scope}`,
        { token, hostToken },
      ),
    listAudit: (workspaceId: string, limit = 50) =>
      requestJson<{ items: OpenworkAuditEntry[] }>(
        baseUrl,
        `/workspace/${workspaceId}/audit?limit=${limit}`,
        { token, hostToken },
      ),
    upsertCommand: (
      workspaceId: string,
      payload: { name: string; description?: string; template: string; agent?: string; model?: string | null; subtask?: boolean },
    ) =>
      requestJson<{ items: OpenworkCommandItem[] }>(baseUrl, `/workspace/${workspaceId}/commands`, {
        token,
        hostToken,
        method: "POST",
        body: payload,
      }),
    deleteCommand: (workspaceId: string, name: string) =>
      requestJson<{ ok: boolean }>(baseUrl, `/workspace/${workspaceId}/commands/${encodeURIComponent(name)}`, {
        token,
        hostToken,
        method: "DELETE",
      }),
    listScheduledJobs: (workspaceId: string) =>
      requestJson<{ items: ScheduledJob[] }>(baseUrl, `/workspace/${workspaceId}/scheduler/jobs`, { token, hostToken }),
    deleteScheduledJob: (workspaceId: string, name: string) =>
      requestJson<{ job: ScheduledJob }>(baseUrl, `/workspace/${workspaceId}/scheduler/jobs/${encodeURIComponent(name)}`,
        {
          token,
          hostToken,
          method: "DELETE",
        },
      ),
    listAgentLabCampaigns: (workspaceId: string) =>
      requestJson<{ items: OpenworkCampaignItem[]; updatedAt: number }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns`,
        { token, hostToken },
      ),
    getAgentLabMiroFishHealth: (workspaceId: string) =>
      requestJson<OpenworkMiroFishHealth>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/mirofish/health`,
        { token, hostToken },
      ),
    getAgentLabReport24h: (workspaceId: string) =>
      requestJson<OpenworkAgentLabReport24h>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/report/24h`,
        { token, hostToken },
      ),
    getAgentLabStats: (workspaceId: string) =>
      requestJson<OpenworkAgentLabStats>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/stats`,
        { token, hostToken },
      ),
    upsertAgentLabCampaign: (
      workspaceId: string,
      payload: {
        id?: string;
        name: string;
        product: string;
        offer: string;
        goal: string;
        budget: number;
        audience?: string;
        locations?: string[];
        channels?: string[];
        status?: OpenworkCampaignStatus;
        simulationSummary?: string;
        guardrails?: OpenworkCampaignGuardrails;
      },
    ) =>
      requestJson<{ items: OpenworkCampaignItem[]; updatedAt: number }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload,
        },
      ),
    deleteAgentLabCampaign: (workspaceId: string, campaignId: string) =>
      requestJson<{ ok: boolean }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}`,
        {
          token,
          hostToken,
          method: "DELETE",
        },
      ),
    simulateAgentLabCampaign: (workspaceId: string, campaignId: string) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        simulatedAt: number;
        simulation: OpenworkCampaignSimulationResult;
        campaign: OpenworkCampaignItem;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/simulate`,
        {
          token,
          hostToken,
          method: "POST",
        },
      ),
    runAgentLabCampaign: (workspaceId: string, campaignId: string) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        sessionId: string;
        ranAt: number;
        status: OpenworkCampaignStatus;
        channelRuns?: OpenworkCampaignChannelRun[];
        simulation?: {
          summary: string;
          confidence: number | null;
          audience: string | null;
          locations: string[];
          channels: string[];
        } | null;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/run`,
        {
          token,
          hostToken,
          method: "POST",
        },
      ),
    getAgentLabCampaignChannelStatus: (workspaceId: string, campaignId: string) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        channelRuns: OpenworkCampaignChannelRun[];
        channels: string[];
        updatedAt: number;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/channels/status`,
        { token, hostToken },
      ),
    runAgentLabCampaignChannels: (
      workspaceId: string,
      campaignId: string,
      payload?: { channels?: string[]; maxRetries?: number },
    ) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        status: OpenworkCampaignStatus;
        channelRuns: OpenworkCampaignChannelRun[];
        failureCount: number;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/channels/run`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload ?? {},
        },
      ),
    feedbackAgentLabCampaign: (
      workspaceId: string,
      campaignId: string,
      payload: {
        outcome: "success" | "failed" | "mixed";
        notes?: string;
        metrics?: OpenworkCampaignMetrics;
      },
    ) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        status: OpenworkCampaignStatus;
        roiGuardrailBreached: boolean;
        guardrailBreached?: boolean;
        guardrailBreaches?: Array<{ code: string; message: string }>;
        derivedMetrics?: { spend: number | null; leads: number | null; roiPct: number | null; cpl: number | null };
        feedbackCount: number;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/feedback`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload,
        },
      ),
    exportAgentLabCampaignWorkflow: (workspaceId: string, campaignId: string, engine: "n8n" = "n8n") =>
      requestJson<OpenworkCampaignWorkflowExport>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/workflow?engine=${encodeURIComponent(engine)}`,
        {
          token,
          hostToken,
        },
      ),
    runAgentLabCampaignWorkflowMcp: (
      workspaceId: string,
      campaignId: string,
      payload?: { maxRetries?: number; dryRun?: boolean },
    ) =>
      requestJson<OpenworkCampaignMcpRunResult>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/workflow/mcp-run`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload ?? {},
        },
      ),
    listAgentLabCampaignWorkflowRuns: (workspaceId: string, campaignId: string) =>
      requestJson<{ items: OpenworkCampaignWorkflowRunItem[]; updatedAt: number }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/workflow/runs`,
        {
          token,
          hostToken,
        },
      ),
    syncAgentLabCampaignWorkflowRun: (workspaceId: string, campaignId: string, runId: string) =>
      requestJson<OpenworkCampaignWorkflowRunSyncResult>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/workflow/runs/${encodeURIComponent(runId)}/sync`,
        {
          token,
          hostToken,
          method: "POST",
        },
      ),
    learnRelaunchCampaign: (
      workspaceId: string,
      campaignId: string,
      payload?: { adjustChannels?: string[]; adjustAudience?: string },
    ) =>
      requestJson<{
        ok: boolean;
        campaignId: string;
        status: OpenworkCampaignStatus;
        simulatedAt: number | null;
        ranAt: number;
        sessionId: string;
        channelRuns: OpenworkCampaignChannelRun[];
        channelFailureCount: number;
      }>(
        baseUrl,
        `/workspace/${workspaceId}/agentlab/campaigns/${encodeURIComponent(campaignId)}/learn-relaunch`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload ?? {},
        },
      ),

    uploadInbox: async (workspaceId: string, file: File, options?: { path?: string }) => {
      const id = workspaceId.trim();
      if (!id) throw new Error("workspaceId is required");
      if (!file) throw new Error("file is required");
      const form = new FormData();
      form.append("file", file);
      if (options?.path?.trim()) {
        form.append("path", options.path.trim());
      }

      const result = await requestMultipartRaw(baseUrl, `/workspace/${encodeURIComponent(id)}/inbox`, {
        token,
        hostToken,
        method: "POST",
        body: form,
        timeoutMs: timeouts.binary,
      });

      if (!result.ok) {
        let message = result.text.trim();
        try {
          const json = message ? JSON.parse(message) : null;
          if (json && typeof json.message === "string") {
            message = json.message;
          }
        } catch {
          // ignore
        }
        throw new OpenworkServerError(result.status, "request_failed", message || "Inbox upload failed");
      }

      const body = result.text.trim();
      if (body) {
        try {
          const parsed = JSON.parse(body) as Partial<OpenworkInboxUploadResult>;
          if (typeof parsed.path === "string" && parsed.path.trim()) {
            return {
              ok: parsed.ok ?? true,
              path: parsed.path.trim(),
              bytes: typeof parsed.bytes === "number" ? parsed.bytes : file.size,
            } satisfies OpenworkInboxUploadResult;
          }
        } catch {
          // ignore invalid JSON and fall back
        }
      }

      return {
        ok: true,
        path: options?.path?.trim() || file.name,
        bytes: file.size,
      } satisfies OpenworkInboxUploadResult;
    },

    listInbox: (workspaceId: string) =>
      requestJson<OpenworkInboxList>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/inbox`, {
        token,
        hostToken,
      }),

    downloadInboxItem: (workspaceId: string, inboxId: string) =>
      requestBinary(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/inbox/${encodeURIComponent(inboxId)}`,
        { token, hostToken, timeoutMs: timeouts.binary },
      ),

    createFileSession: (workspaceId: string, options?: { ttlSeconds?: number; write?: boolean }) =>
      requestJson<{ session: OpenworkFileSession }>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/files/sessions`, {
        token,
        hostToken,
        method: "POST",
        body: {
          ...(typeof options?.ttlSeconds === "number" ? { ttlSeconds: options.ttlSeconds } : {}),
          ...(typeof options?.write === "boolean" ? { write: options.write } : {}),
        },
      }),

    renewFileSession: (sessionId: string, options?: { ttlSeconds?: number }) =>
      requestJson<{ session: OpenworkFileSession }>(baseUrl, `/files/sessions/${encodeURIComponent(sessionId)}/renew`, {
        token,
        hostToken,
        method: "POST",
        body: {
          ...(typeof options?.ttlSeconds === "number" ? { ttlSeconds: options.ttlSeconds } : {}),
        },
      }),

    closeFileSession: (sessionId: string) =>
      requestJson<{ ok: boolean }>(baseUrl, `/files/sessions/${encodeURIComponent(sessionId)}`, {
        token,
        hostToken,
        method: "DELETE",
      }),

    getFileCatalogSnapshot: (
      sessionId: string,
      options?: { prefix?: string; after?: string; includeDirs?: boolean; limit?: number },
    ) => {
      const params = new URLSearchParams();
      if (options?.prefix?.trim()) params.set("prefix", options.prefix.trim());
      if (options?.after?.trim()) params.set("after", options.after.trim());
      if (typeof options?.includeDirs === "boolean") params.set("includeDirs", options.includeDirs ? "true" : "false");
      if (typeof options?.limit === "number") params.set("limit", String(options.limit));
      const query = params.toString();
      return requestJson<{
        sessionId: string;
        workspaceId: string;
        generatedAt: number;
        cursor: number;
        total: number;
        truncated: boolean;
        nextAfter?: string;
        items: OpenworkFileCatalogEntry[];
      }>(
        baseUrl,
        `/files/sessions/${encodeURIComponent(sessionId)}/catalog/snapshot${query ? `?${query}` : ""}`,
        { token, hostToken },
      );
    },

    listFileSessionEvents: (sessionId: string, options?: { since?: number }) => {
      const query = typeof options?.since === "number" ? `?since=${encodeURIComponent(String(options.since))}` : "";
      return requestJson<{ items: OpenworkFileSessionEvent[]; cursor: number }>(
        baseUrl,
        `/files/sessions/${encodeURIComponent(sessionId)}/catalog/events${query}`,
        { token, hostToken },
      );
    },

    readFileBatch: (sessionId: string, paths: string[]) =>
      requestJson<OpenworkFileReadBatchResult>(baseUrl, `/files/sessions/${encodeURIComponent(sessionId)}/read-batch`, {
        token,
        hostToken,
        method: "POST",
        body: { paths },
      }),

    writeFileBatch: (
      sessionId: string,
      writes: Array<{ path: string; contentBase64: string; ifMatchRevision?: string; force?: boolean }>,
    ) =>
      requestJson<OpenworkFileWriteBatchResult>(baseUrl, `/files/sessions/${encodeURIComponent(sessionId)}/write-batch`, {
        token,
        hostToken,
        method: "POST",
        body: { writes },
      }),

    runFileBatchOps: (
      sessionId: string,
      operations: Array<
        | { type: "mkdir"; path: string }
        | { type: "delete"; path: string; recursive?: boolean }
        | { type: "rename"; from: string; to: string }
      >,
    ) =>
      requestJson<OpenworkFileOpsBatchResult>(baseUrl, `/files/sessions/${encodeURIComponent(sessionId)}/ops`, {
        token,
        hostToken,
        method: "POST",
        body: { operations },
      }),

    readWorkspaceFile: (workspaceId: string, path: string) =>
      requestJson<OpenworkWorkspaceFileContent>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/files/content?path=${encodeURIComponent(path)}`,
        { token, hostToken },
      ),

    writeWorkspaceFile: (
      workspaceId: string,
      payload: { path: string; content: string; baseUpdatedAt?: number | null; force?: boolean },
    ) =>
      requestJson<OpenworkWorkspaceFileWriteResult>(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/files/content`,
        {
          token,
          hostToken,
          method: "POST",
          body: payload,
        },
      ),

    listArtifacts: (workspaceId: string) =>
      requestJson<OpenworkArtifactList>(baseUrl, `/workspace/${encodeURIComponent(workspaceId)}/artifacts`, {
        token,
        hostToken,
      }),

    downloadArtifact: (workspaceId: string, artifactId: string) =>
      requestBinary(
        baseUrl,
        `/workspace/${encodeURIComponent(workspaceId)}/artifacts/${encodeURIComponent(artifactId)}`,
        { token, hostToken, timeoutMs: timeouts.binary },
      ),
  };
}

export type OpenworkServerClient = ReturnType<typeof createOpenworkServerClient>;
