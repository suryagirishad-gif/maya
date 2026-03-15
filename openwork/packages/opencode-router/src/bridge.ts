import { setTimeout as delay } from "node:timers/promises";

import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import type { Logger } from "pino";

import type { Config, ChannelName, OpenCodeRouterConfigFile } from "./config.js";
import { readConfigFile, writeConfigFile } from "./config.js";
import { BridgeStore } from "./db.js";
import { classifyDeliveryError } from "./delivery.js";
import { normalizeEvent } from "./events.js";
import { startHealthServer, type HealthSnapshot } from "./health.js";
import { type InboundMessagePart, type MessageDeliveryResult, type OutboundMessagePart, normalizeOutboundParts, summarizeInboundPartsForPrompt, summarizeInboundPartsForReporter, textFromInboundParts } from "./media.js";
import { MediaStore } from "./media-store.js";
import { buildPermissionRules, createClient } from "./opencode.js";
import { chunkText, formatInputSummary, truncateText } from "./text.js";
import { createSlackAdapter } from "./slack.js";
import { createTelegramAdapter, isTelegramPeerId } from "./telegram.js";
import { createDiscordAdapter } from "./discord.js";
import { createEmailAdapter } from "./email.js";
import { createBlueskyAdapter } from "./bluesky.js";
import { createFacebookAdapter } from "./facebook.js";
import { createFeishuAdapter } from "./feishu.js";
import { createGoogleChatAdapter } from "./googlechat.js";
import { createLineAdapter } from "./line.js";
import { createLinkedInAdapter } from "./linkedin.js";
import { createMastodonAdapter } from "./mastodon.js";
import { createMatrixAdapter } from "./matrix.js";
import { createMattermostAdapter } from "./mattermost.js";
import { createIrcAdapter } from "./irc.js";
import { createXmppAdapter } from "./xmpp.js";
import { createGuildedAdapter } from "./guilded.js";
import { createRevoltAdapter } from "./revolt.js";
import { createKeybaseAdapter } from "./keybase.js";
import { createDiscourseAdapter } from "./discourse.js";
import { createGitterAdapter } from "./gitter.js";
import { createThreemaAdapter } from "./threema.js";
import { createNostrAdapter } from "./nostr.js";
import { createMumbleAdapter } from "./mumble.js";
import { createNextcloudTalkAdapter } from "./nextcloudtalk.js";
import { createRocketChatAdapter } from "./rocketchat.js";
import { createNtfyAdapter } from "./ntfy.js";
import { createGotifyAdapter } from "./gotify.js";
import { createPumbleAdapter } from "./pumble.js";
import { createFlockAdapter } from "./flock.js";
import { createTwistAdapter } from "./twist.js";
import { createDingTalkAdapter } from "./dingtalk.js";
import { createZaloAdapter } from "./zalo.js";
import { createRedditAdapter } from "./reddit.js";
import { createSignalAdapter } from "./signal.js";
import { createTeamsAdapter } from "./teams.js";
import { createTwitchAdapter } from "./twitch.js";
import { createWebexAdapter } from "./webex.js";
import { createWebhooksAdapter } from "./webhooks.js";
import { createWhatsAppAdapter } from "./whatsapp.js";
import { createViberAdapter } from "./viber.js";
import { createZulipAdapter } from "./zulip.js";

type Adapter = {
  key: string;
  name: ChannelName;
  identityId: string;
  maxTextLength: number;
  getRuntimeStatus?: () => Record<string, unknown>;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage?: (peerId: string, message: { parts: OutboundMessagePart[] }) => Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
  sendFile?: (peerId: string, filePath: string, caption?: string) => Promise<void>;
  sendTyping?: (peerId: string) => Promise<void>;
};

type AdapterStartResult =
  | { status: "started" }
  | { status: "timeout" }
  | { status: "error"; error: unknown };

async function startAdapterBounded(
  adapter: Adapter,
  options: { timeoutMs: number; onError?: (error: unknown) => void },
): Promise<AdapterStartResult> {
  const outcome = adapter
    .start()
    .then(() => ({ ok: true as const }))
    .catch((error) => ({ ok: false as const, error }));

  if (options.onError) {
    void outcome.then((result) => {
      if (!result.ok) {
        options.onError?.(result.error);
      }
    });
  }

  const winner = await Promise.race([
    outcome.then((result) => ({ kind: "outcome" as const, result })),
    delay(options.timeoutMs).then(() => ({ kind: "timeout" as const })),
  ]);

  if (winner.kind === "timeout") return { status: "timeout" };
  if (winner.result.ok) return { status: "started" };
  return { status: "error", error: winner.result.error };
}

type OutboundKind = "reply" | "system" | "tool";

type BridgeDeps = {
  client?: ReturnType<typeof createClient>;
  clientFactory?: (directory: string) => ReturnType<typeof createClient>;
  store?: BridgeStore;
  adapters?: Map<string, Adapter>;
  disableEventStream?: boolean;
  disableHealthServer?: boolean;
};

export type BridgeReporter = {
  onStatus?: (message: string) => void;
  onInbound?: (message: {
    channel: ChannelName;
    identityId: string;
    peerId: string;
    text: string;
    fromMe?: boolean;
  }) => void;
  onOutbound?: (message: {
    channel: ChannelName;
    identityId: string;
    peerId: string;
    text: string;
    kind: OutboundKind;
  }) => void;
};

type InboundMessage = {
  channel: ChannelName;
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
  fromMe?: boolean;
};

type SendTargetDelivery = {
  identityId: string;
  peerId: string;
  attemptedParts: number;
  sentParts: number;
  partResults: MessageDeliveryResult["partResults"];
};

type ModelRef = {
  providerID: string;
  modelID: string;
};

type RunState = {
  key: string;
  directory: string;
  sessionID: string;
  channel: ChannelName;
  identityId: string;
  adapterKey: string;
  peerId: string;
  peerKey: string;
  toolUpdatesEnabled: boolean;
  seenToolStates: Map<string, string>;
  thinkingLabel?: string;
  thinkingActive?: boolean;
};

const TOOL_LABELS: Record<string, string> = {
  bash: "bash",
  read: "read",
  write: "write",
  edit: "edit",
  patch: "patch",
  multiedit: "edit",
  grep: "grep",
  glob: "glob",
  task: "agent",
  webfetch: "webfetch",
};

const CHANNEL_LABELS: Record<ChannelName, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  discord: "Discord",
  matrix: "Matrix",
  email: "Email",
  webhooks: "Webhooks",
  signal: "Signal",
  teams: "Microsoft Teams",
  mattermost: "Mattermost",
  googlechat: "Google Chat",
  webex: "Webex",
  feishu: "Feishu/Lark",
  zulip: "Zulip",
  line: "LINE",
  viber: "Viber",
  facebook: "Facebook Messenger",
  mastodon: "Mastodon",
  bluesky: "Bluesky",
  reddit: "Reddit",
  linkedin: "LinkedIn",
  twitch: "Twitch",
  irc: "IRC",
  xmpp: "XMPP",
  guilded: "Guilded",
  revolt: "Revolt",
  keybase: "Keybase",
  discourse: "Discourse",
  gitter: "Gitter",
  threema: "Threema",
  nostr: "Nostr",
  mumble: "Mumble",
  nextcloudtalk: "Nextcloud Talk",
  rocketchat: "Rocket.Chat",
  ntfy: "Ntfy",
  gotify: "Gotify",
  pumble: "Pumble",
  flock: "Flock",
  twist: "Twist",
  dingtalk: "DingTalk",
  zalo: "Zalo",
  slack: "Slack",
};

const TYPING_INTERVAL_MS = 6000;
const OPENCODE_ROUTER_AGENT_FILE_RELATIVE_PATH = ".opencode/agents/opencode-router.md";
const OPENCODE_ROUTER_AGENT_MAX_CHARS = 16_000;
const DEFAULT_MESSAGING_AGENT_INSTRUCTIONS = [
  "Respond for non-technical users first.",
  "Do not tell users to run router commands; use tools on their behalf.",
  "Never expose raw peer IDs or Telegram chat IDs unless the user explicitly asks for debug details.",
  "Do not ask end users for peer IDs or identity IDs.",
  "For Telegram send requests, try delivery immediately using existing bindings or direct tool calls.",
  "If Telegram returns 'chat not found', explain that the recipient must message the bot first (for example with /start), then ask the user to retry.",
  "Keep status updates concise and action-oriented.",
].join("\n");

type MessagingAgentConfig = {
  filePath: string;
  loaded: boolean;
  selectedAgent?: string;
  instructions: string;
};

// Model presets for quick switching
const MODEL_PRESETS: Record<string, ModelRef> = {
  opus: { providerID: "anthropic", modelID: "claude-opus-4-5-20251101" },
  codex: { providerID: "openai", modelID: "gpt-5.2-codex" },
};

// Per-user model overrides (channel:peerId -> ModelRef)
const userModelOverrides = new Map<string, ModelRef>();

function getUserModelKey(channel: ChannelName, identityId: string, peerId: string): string {
  return `${channel}:${identityId}:${peerId}`;
}

function getUserModel(channel: ChannelName, identityId: string, peerId: string, defaultModel?: ModelRef): ModelRef | undefined {
  const key = getUserModelKey(channel, identityId, peerId);
  return userModelOverrides.get(key) ?? defaultModel;
}

function setUserModel(channel: ChannelName, identityId: string, peerId: string, model: ModelRef | undefined): void {
  const key = getUserModelKey(channel, identityId, peerId);
  if (model) {
    userModelOverrides.set(key, model);
  } else {
    userModelOverrides.delete(key);
  }
}

function adapterKey(channel: ChannelName, identityId: string): string {
  return `${channel}:${identityId}`;
}

function invalidTelegramPeerIdError(): Error & { status?: number } {
  const error = new Error(
    "Telegram requires a numeric chat_id for direct targets. Usernames like @name cannot be used as peerId.",
  ) as Error & { status?: number };
  error.status = 400;
  return error;
}

const PAIRING_CODE_HASH_PATTERN = /^[a-f0-9]{64}$/;

function normalizeTelegramAccess(value: unknown): "public" | "private" {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return raw === "private" ? "private" : "public";
}

function normalizePairingCodeHash(value: unknown): string {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!PAIRING_CODE_HASH_PATTERN.test(raw)) return "";
  return raw;
}

function normalizePairingCodeValue(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function hashPairingCode(value: string): string {
  return createHash("sha256").update(normalizePairingCodeValue(value)).digest("hex");
}

function extractPairingCodeFromCommand(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^\/pair(?:@[A-Za-z0-9_]+)?\s+(.+)$/i);
  if (!match?.[1]) return "";
  return normalizePairingCodeValue(match[1]);
}

function normalizeIdentityId(value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "default";
  const safe = trimmed.replace(/[^a-zA-Z0-9_.-]+/g, "-");
  const cleaned = safe.replace(/^-+|-+$/g, "").slice(0, 48);
  return cleaned || "default";
}

export async function startBridge(config: Config, logger: Logger, reporter?: BridgeReporter, deps: BridgeDeps = {}) {
  const reportStatus = reporter?.onStatus;
  const clients = new Map<string, ReturnType<typeof createClient>>();
  const defaultDirectory = config.opencodeDirectory;
  const workspaceRoot = resolve(defaultDirectory || process.cwd());
  const mediaStore = new MediaStore(join(workspaceRoot, ".opencode-router", "media"));
  await mediaStore.ensureReady();
  const workspaceAgentFilePath = join(workspaceRoot, OPENCODE_ROUTER_AGENT_FILE_RELATIVE_PATH);
  const agentPromptCache = new Map<string, { mtimeMs: number; config: MessagingAgentConfig }>();
  let latestAgentConfig: MessagingAgentConfig = {
    filePath: workspaceAgentFilePath,
    loaded: false,
    instructions: "",
  };

  const parseMessagingAgentFile = (content: string): { selectedAgent?: string; instructions: string } => {
    const lines = content.split(/\r?\n/);
    let start = 0;
    while (start < lines.length && !lines[start]?.trim()) {
      start += 1;
    }

    let selectedAgent: string | undefined;
    if (start < lines.length) {
      const first = lines[start]?.trim() ?? "";
      const match = first.match(/^@agent\s+([A-Za-z0-9_.:/-]+)$/);
      if (match?.[1]) {
        selectedAgent = match[1];
        lines.splice(start, 1);
      }
    }

    const instructions = lines.join("\n").trim();
    return { ...(selectedAgent ? { selectedAgent } : {}), instructions };
  };

  const loadMessagingAgentConfig = async (): Promise<MessagingAgentConfig> => {
    const filePath = workspaceAgentFilePath;
    try {
      const info = await stat(filePath);
      if (!info.isFile()) {
        agentPromptCache.delete(filePath);
        latestAgentConfig = { filePath, loaded: false, instructions: "" };
        return latestAgentConfig;
      }

      const cached = agentPromptCache.get(filePath);
      if (cached && cached.mtimeMs === info.mtimeMs) {
        latestAgentConfig = cached.config;
        return latestAgentConfig;
      }

      const raw = (await readFile(filePath, "utf8")).trim();
      if (!raw) {
        const next: MessagingAgentConfig = { filePath, loaded: false, instructions: "" };
        agentPromptCache.set(filePath, { mtimeMs: info.mtimeMs, config: next });
        latestAgentConfig = next;
        return next;
      }

      const truncated = raw.length > OPENCODE_ROUTER_AGENT_MAX_CHARS ? raw.slice(0, OPENCODE_ROUTER_AGENT_MAX_CHARS) : raw;
      const parsed = parseMessagingAgentFile(truncated);
      const next: MessagingAgentConfig = {
        filePath,
        loaded: Boolean(parsed.instructions || parsed.selectedAgent),
        ...(parsed.selectedAgent ? { selectedAgent: parsed.selectedAgent } : {}),
        instructions: parsed.instructions,
      };
      agentPromptCache.set(filePath, { mtimeMs: info.mtimeMs, config: next });
      latestAgentConfig = next;
      return next;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        agentPromptCache.delete(filePath);
        latestAgentConfig = { filePath, loaded: false, instructions: "" };
        return latestAgentConfig;
      }
      logger.warn({ error, filePath }, "failed to load opencode-router agent file");
      latestAgentConfig = { filePath, loaded: false, instructions: "" };
      return latestAgentConfig;
    }
  };

  const isDangerousRootDirectory = (dir: string) => {
    const normalized = dir.trim();
    if (!normalized) return true;
    if (process.platform !== "win32") {
      return normalized === "/";
    }
    // Windows roots like C:, C:/, C:\
    return /^[a-zA-Z]:\/?$/.test(normalized.replace(/\\/g, "/"));
  };

  const resolveIdentityDirectory = (channel: ChannelName, identityId: string): string => {
    const id = identityId.trim();
    if (!id) return "";
    if (channel === "telegram") {
      const bot = config.telegramBots.find((entry) => entry.id === id);
      return typeof (bot as any)?.directory === "string" ? String((bot as any).directory).trim() : "";
    }
    if (channel === "whatsapp") {
      const account = config.whatsappAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "discord") {
      const bot = config.discordBots.find((entry) => entry.id === id);
      return typeof (bot as any)?.directory === "string" ? String((bot as any).directory).trim() : "";
    }
    if (channel === "matrix") {
      const account = config.matrixAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "email") {
      const account = config.emailAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "webhooks") {
      const account = config.webhooksAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "signal") {
      const account = config.signalAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "teams") {
      const account = config.teamsAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "mattermost") {
      const account = config.mattermostAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "googlechat") {
      const account = config.googlechatAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "webex") {
      const account = config.webexAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "feishu") {
      const account = config.feishuAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "zulip") {
      const account = config.zulipAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "line") {
      const account = config.lineAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "viber") {
      const account = config.viberAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "facebook") {
      const account = config.facebookAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "mastodon") {
      const account = config.mastodonAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "bluesky") {
      const account = config.blueskyAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "reddit") {
      const account = config.redditAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "linkedin") {
      const account = config.linkedinAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "twitch") {
      const account = config.twitchAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "irc") {
      const account = config.ircAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "xmpp") {
      const account = config.xmppAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "guilded") {
      const account = config.guildedAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "revolt") {
      const account = config.revoltAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "keybase") {
      const account = config.keybaseAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "discourse") {
      const account = config.discourseAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "gitter") {
      const account = config.gitterAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "threema") {
      const account = config.threemaAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "nostr") {
      const account = config.nostrAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "mumble") {
      const account = config.mumbleAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "nextcloudtalk") {
      const account = config.nextcloudtalkAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "rocketchat") {
      const account = config.rocketchatAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "ntfy") {
      const account = config.ntfyAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "gotify") {
      const account = config.gotifyAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "pumble") {
      const account = config.pumbleAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "flock") {
      const account = config.flockAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "twist") {
      const account = config.twistAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "dingtalk") {
      const account = config.dingtalkAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    if (channel === "zalo") {
      const account = config.zaloAccounts.find((entry) => entry.id === id);
      return typeof (account as any)?.directory === "string" ? String((account as any).directory).trim() : "";
    }
    const app = config.slackApps.find((entry) => entry.id === id);
    return typeof (app as any)?.directory === "string" ? String((app as any).directory).trim() : "";
  };

  const resolveTelegramIdentityAccess = (
    identityId: string,
  ): { access: "public" | "private"; pairingCodeHash: string } => {
    const id = identityId.trim();
    if (!id) {
      return { access: "public", pairingCodeHash: "" };
    }
    const bot = config.telegramBots.find((entry) => entry.id === id);
    if (!bot) {
      return { access: "public", pairingCodeHash: "" };
    }
    const access = normalizeTelegramAccess((bot as any).access);
    const pairingCodeHash = normalizePairingCodeHash((bot as any).pairingCodeHash);
    if (access !== "private") {
      return { access: "public", pairingCodeHash: "" };
    }
    return { access: "private", pairingCodeHash };
  };

  const listIdentityConfigs = (channel: ChannelName): Array<{ id: string; directory: string }> => {
    if (channel === "telegram") {
      return config.telegramBots.map((bot) => ({ id: bot.id, directory: (bot.directory ?? "").trim() }));
    }
    if (channel === "whatsapp") {
      return config.whatsappAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "discord") {
      return config.discordBots.map((bot) => ({ id: bot.id, directory: (bot.directory ?? "").trim() }));
    }
    if (channel === "matrix") {
      return config.matrixAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "email") {
      return config.emailAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "webhooks") {
      return config.webhooksAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "signal") {
      return config.signalAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "teams") {
      return config.teamsAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "mattermost") {
      return config.mattermostAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "googlechat") {
      return config.googlechatAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "webex") {
      return config.webexAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "feishu") {
      return config.feishuAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "zulip") {
      return config.zulipAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "line") {
      return config.lineAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "viber") {
      return config.viberAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "facebook") {
      return config.facebookAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "mastodon") {
      return config.mastodonAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "bluesky") {
      return config.blueskyAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "reddit") {
      return config.redditAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "linkedin") {
      return config.linkedinAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "twitch") {
      return config.twitchAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "irc") {
      return config.ircAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "xmpp") {
      return config.xmppAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "guilded") {
      return config.guildedAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "revolt") {
      return config.revoltAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "keybase") {
      return config.keybaseAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "discourse") {
      return config.discourseAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "gitter") {
      return config.gitterAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "threema") {
      return config.threemaAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "nostr") {
      return config.nostrAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "mumble") {
      return config.mumbleAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "nextcloudtalk") {
      return config.nextcloudtalkAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "rocketchat") {
      return config.rocketchatAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "ntfy") {
      return config.ntfyAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "gotify") {
      return config.gotifyAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "pumble") {
      return config.pumbleAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "flock") {
      return config.flockAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "twist") {
      return config.twistAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "dingtalk") {
      return config.dingtalkAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    if (channel === "zalo") {
      return config.zaloAccounts.map((account) => ({ id: account.id, directory: (account.directory ?? "").trim() }));
    }
    return config.slackApps.map((app) => ({ id: app.id, directory: (app.directory ?? "").trim() }));
  };

  const getClient = (directory?: string | null) => {
    const resolved = (directory ?? "").trim() || defaultDirectory;
    if (deps.client && resolved === defaultDirectory) {
      return deps.client;
    }
    const existing = clients.get(resolved);
    if (existing) return existing;
    const next = deps.clientFactory ? deps.clientFactory(resolved) : createClient(config, resolved);
    clients.set(resolved, next);
    return next;
  };

  const rootClient = getClient(defaultDirectory);
  const store = deps.store ?? new BridgeStore(config.dbPath);

  logger.debug(
    {
      configPath: config.configPath,
      opencodeUrl: config.opencodeUrl,
      opencodeDirectory: config.opencodeDirectory,
      telegramBots: config.telegramBots.map((bot) => ({ id: bot.id, enabled: bot.enabled !== false })),
      whatsappAccounts: config.whatsappAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      discordBots: config.discordBots.map((bot) => ({ id: bot.id, enabled: bot.enabled !== false })),
      matrixAccounts: config.matrixAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      emailAccounts: config.emailAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      webhooksAccounts: config.webhooksAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      signalAccounts: config.signalAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      teamsAccounts: config.teamsAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      mattermostAccounts: config.mattermostAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      googlechatAccounts: config.googlechatAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      webexAccounts: config.webexAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      feishuAccounts: config.feishuAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      zulipAccounts: config.zulipAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      lineAccounts: config.lineAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      viberAccounts: config.viberAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      facebookAccounts: config.facebookAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      mastodonAccounts: config.mastodonAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      blueskyAccounts: config.blueskyAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      redditAccounts: config.redditAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      linkedinAccounts: config.linkedinAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      twitchAccounts: config.twitchAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      ircAccounts: config.ircAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      xmppAccounts: config.xmppAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      guildedAccounts: config.guildedAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      revoltAccounts: config.revoltAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      keybaseAccounts: config.keybaseAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      discourseAccounts: config.discourseAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      gitterAccounts: config.gitterAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      threemaAccounts: config.threemaAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      nostrAccounts: config.nostrAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      mumbleAccounts: config.mumbleAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      nextcloudtalkAccounts: config.nextcloudtalkAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      rocketchatAccounts: config.rocketchatAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      ntfyAccounts: config.ntfyAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      gotifyAccounts: config.gotifyAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      pumbleAccounts: config.pumbleAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      flockAccounts: config.flockAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      twistAccounts: config.twistAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      dingtalkAccounts: config.dingtalkAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      zaloAccounts: config.zaloAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false })),
      slackApps: config.slackApps.map((app) => ({ id: app.id, enabled: app.enabled !== false })),
      groupsEnabled: config.groupsEnabled,
      permissionMode: config.permissionMode,
      toolUpdatesEnabled: config.toolUpdatesEnabled,
    },
    "bridge config",
  );

  const adapters = deps.adapters ?? new Map<string, Adapter>();
  const usingInjectedAdapters = Boolean(deps.adapters);

  if (!usingInjectedAdapters) {
    const enabledTelegram = config.telegramBots.filter((bot) => bot.enabled !== false);
    if (enabledTelegram.length === 0) {
      logger.info("telegram adapters disabled");
      reportStatus?.("Telegram adapters disabled.");
    }
    for (const bot of enabledTelegram) {
      const key = adapterKey("telegram", bot.id);
      logger.debug({ identityId: bot.id }, "telegram adapter enabled");
      const base = createTelegramAdapter(bot, config, logger, handleInbound, mediaStore);
      adapters.set(key, { ...base, key });
    }

    const enabledSlack = config.slackApps.filter((app) => app.enabled !== false);
    if (enabledSlack.length === 0) {
      logger.info("slack adapters disabled");
      reportStatus?.("Slack adapters disabled.");
    }
    for (const app of enabledSlack) {
      const key = adapterKey("slack", app.id);
      logger.debug({ identityId: app.id }, "slack adapter enabled");
      const base = createSlackAdapter(app, config, logger, handleInbound, undefined, mediaStore);
      adapters.set(key, { ...base, key });
    }

    const enabledWhatsApp = config.whatsappAccounts.filter((account) => account.enabled !== false);
    if (enabledWhatsApp.length === 0) {
      logger.info("whatsapp adapters disabled");
      reportStatus?.("WhatsApp adapters disabled.");
    }
    for (const account of enabledWhatsApp) {
      const key = adapterKey("whatsapp", account.id);
      logger.debug({ identityId: account.id }, "whatsapp adapter enabled");
      const base = createWhatsAppAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledDiscord = config.discordBots.filter((bot) => bot.enabled !== false);
    if (enabledDiscord.length === 0) {
      logger.info("discord adapters disabled");
      reportStatus?.("Discord adapters disabled.");
    }
    for (const bot of enabledDiscord) {
      const key = adapterKey("discord", bot.id);
      logger.debug({ identityId: bot.id }, "discord adapter enabled");
      const base = createDiscordAdapter(bot, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledMatrix = config.matrixAccounts.filter((account) => account.enabled !== false);
    if (enabledMatrix.length === 0) {
      logger.info("matrix adapters disabled");
      reportStatus?.("Matrix adapters disabled.");
    }
    for (const account of enabledMatrix) {
      const key = adapterKey("matrix", account.id);
      logger.debug({ identityId: account.id }, "matrix adapter enabled");
      const base = createMatrixAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledEmail = config.emailAccounts.filter((account) => account.enabled !== false);
    if (enabledEmail.length === 0) {
      logger.info("email adapters disabled");
      reportStatus?.("Email adapters disabled.");
    }
    for (const account of enabledEmail) {
      const key = adapterKey("email", account.id);
      logger.debug({ identityId: account.id }, "email adapter enabled");
      const base = createEmailAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledWebhooks = config.webhooksAccounts.filter((account) => account.enabled !== false);
    if (enabledWebhooks.length === 0) {
      logger.info("webhooks adapters disabled");
      reportStatus?.("Webhooks adapters disabled.");
    }
    for (const account of enabledWebhooks) {
      const key = adapterKey("webhooks", account.id);
      logger.debug({ identityId: account.id }, "webhooks adapter enabled");
      const base = createWebhooksAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledSignal = config.signalAccounts.filter((account) => account.enabled !== false);
    if (enabledSignal.length === 0) {
      logger.info("signal adapters disabled");
      reportStatus?.("Signal adapters disabled.");
    }
    for (const account of enabledSignal) {
      const key = adapterKey("signal", account.id);
      logger.debug({ identityId: account.id }, "signal adapter enabled");
      const base = createSignalAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledTeams = config.teamsAccounts.filter((account) => account.enabled !== false);
    if (enabledTeams.length === 0) {
      logger.info("teams adapters disabled");
      reportStatus?.("Teams adapters disabled.");
    }
    for (const account of enabledTeams) {
      const key = adapterKey("teams", account.id);
      logger.debug({ identityId: account.id }, "teams adapter enabled");
      const base = createTeamsAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledMattermost = config.mattermostAccounts.filter((account) => account.enabled !== false);
    if (enabledMattermost.length === 0) {
      logger.info("mattermost adapters disabled");
      reportStatus?.("Mattermost adapters disabled.");
    }
    for (const account of enabledMattermost) {
      const key = adapterKey("mattermost", account.id);
      logger.debug({ identityId: account.id }, "mattermost adapter enabled");
      const base = createMattermostAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledGoogleChat = config.googlechatAccounts.filter((account) => account.enabled !== false);
    if (enabledGoogleChat.length === 0) {
      logger.info("googlechat adapters disabled");
      reportStatus?.("Google Chat adapters disabled.");
    }
    for (const account of enabledGoogleChat) {
      const key = adapterKey("googlechat", account.id);
      logger.debug({ identityId: account.id }, "googlechat adapter enabled");
      const base = createGoogleChatAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledWebex = config.webexAccounts.filter((account) => account.enabled !== false);
    if (enabledWebex.length === 0) {
      logger.info("webex adapters disabled");
      reportStatus?.("Webex adapters disabled.");
    }
    for (const account of enabledWebex) {
      const key = adapterKey("webex", account.id);
      logger.debug({ identityId: account.id }, "webex adapter enabled");
      const base = createWebexAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledFeishu = config.feishuAccounts.filter((account) => account.enabled !== false);
    if (enabledFeishu.length === 0) {
      logger.info("feishu adapters disabled");
      reportStatus?.("Feishu/Lark adapters disabled.");
    }
    for (const account of enabledFeishu) {
      const key = adapterKey("feishu", account.id);
      logger.debug({ identityId: account.id }, "feishu adapter enabled");
      const base = createFeishuAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledZulip = config.zulipAccounts.filter((account) => account.enabled !== false);
    if (enabledZulip.length === 0) {
      logger.info("zulip adapters disabled");
      reportStatus?.("Zulip adapters disabled.");
    }
    for (const account of enabledZulip) {
      const key = adapterKey("zulip", account.id);
      logger.debug({ identityId: account.id }, "zulip adapter enabled");
      const base = createZulipAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledLine = config.lineAccounts.filter((account) => account.enabled !== false);
    if (enabledLine.length === 0) {
      logger.info("line adapters disabled");
      reportStatus?.("LINE adapters disabled.");
    }
    for (const account of enabledLine) {
      const key = adapterKey("line", account.id);
      logger.debug({ identityId: account.id }, "line adapter enabled");
      const base = createLineAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledViber = config.viberAccounts.filter((account) => account.enabled !== false);
    if (enabledViber.length === 0) {
      logger.info("viber adapters disabled");
      reportStatus?.("Viber adapters disabled.");
    }
    for (const account of enabledViber) {
      const key = adapterKey("viber", account.id);
      logger.debug({ identityId: account.id }, "viber adapter enabled");
      const base = createViberAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledFacebook = config.facebookAccounts.filter((account) => account.enabled !== false);
    if (enabledFacebook.length === 0) {
      logger.info("facebook adapters disabled");
      reportStatus?.("Facebook Messenger adapters disabled.");
    }
    for (const account of enabledFacebook) {
      const key = adapterKey("facebook", account.id);
      logger.debug({ identityId: account.id }, "facebook adapter enabled");
      const base = createFacebookAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledMastodon = config.mastodonAccounts.filter((account) => account.enabled !== false);
    if (enabledMastodon.length === 0) {
      logger.info("mastodon adapters disabled");
      reportStatus?.("Mastodon adapters disabled.");
    }
    for (const account of enabledMastodon) {
      const key = adapterKey("mastodon", account.id);
      logger.debug({ identityId: account.id }, "mastodon adapter enabled");
      const base = createMastodonAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledBluesky = config.blueskyAccounts.filter((account) => account.enabled !== false);
    if (enabledBluesky.length === 0) {
      logger.info("bluesky adapters disabled");
      reportStatus?.("Bluesky adapters disabled.");
    }
    for (const account of enabledBluesky) {
      const key = adapterKey("bluesky", account.id);
      logger.debug({ identityId: account.id }, "bluesky adapter enabled");
      const base = createBlueskyAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledReddit = config.redditAccounts.filter((account) => account.enabled !== false);
    if (enabledReddit.length === 0) {
      logger.info("reddit adapters disabled");
      reportStatus?.("Reddit adapters disabled.");
    }
    for (const account of enabledReddit) {
      const key = adapterKey("reddit", account.id);
      logger.debug({ identityId: account.id }, "reddit adapter enabled");
      const base = createRedditAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledLinkedIn = config.linkedinAccounts.filter((account) => account.enabled !== false);
    if (enabledLinkedIn.length === 0) {
      logger.info("linkedin adapters disabled");
      reportStatus?.("LinkedIn adapters disabled.");
    }
    for (const account of enabledLinkedIn) {
      const key = adapterKey("linkedin", account.id);
      logger.debug({ identityId: account.id }, "linkedin adapter enabled");
      const base = createLinkedInAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledTwitch = config.twitchAccounts.filter((account) => account.enabled !== false);
    if (enabledTwitch.length === 0) {
      logger.info("twitch adapters disabled");
      reportStatus?.("Twitch adapters disabled.");
    }
    for (const account of enabledTwitch) {
      const key = adapterKey("twitch", account.id);
      logger.debug({ identityId: account.id }, "twitch adapter enabled");
      const base = createTwitchAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledIrc = config.ircAccounts.filter((account) => account.enabled !== false);
    if (enabledIrc.length === 0) {
      logger.info("irc adapters disabled");
      reportStatus?.("IRC adapters disabled.");
    }
    for (const account of enabledIrc) {
      const key = adapterKey("irc", account.id);
      logger.debug({ identityId: account.id }, "irc adapter enabled");
      const base = createIrcAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledXmpp = config.xmppAccounts.filter((account) => account.enabled !== false);
    if (enabledXmpp.length === 0) {
      logger.info("xmpp adapters disabled");
      reportStatus?.("XMPP adapters disabled.");
    }
    for (const account of enabledXmpp) {
      const key = adapterKey("xmpp", account.id);
      logger.debug({ identityId: account.id }, "xmpp adapter enabled");
      const base = createXmppAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledGuilded = config.guildedAccounts.filter((account) => account.enabled !== false);
    if (enabledGuilded.length === 0) {
      logger.info("guilded adapters disabled");
      reportStatus?.("Guilded adapters disabled.");
    }
    for (const account of enabledGuilded) {
      const key = adapterKey("guilded", account.id);
      logger.debug({ identityId: account.id }, "guilded adapter enabled");
      const base = createGuildedAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledRevolt = config.revoltAccounts.filter((account) => account.enabled !== false);
    if (enabledRevolt.length === 0) {
      logger.info("revolt adapters disabled");
      reportStatus?.("Revolt adapters disabled.");
    }
    for (const account of enabledRevolt) {
      const key = adapterKey("revolt", account.id);
      logger.debug({ identityId: account.id }, "revolt adapter enabled");
      const base = createRevoltAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledKeybase = config.keybaseAccounts.filter((account) => account.enabled !== false);
    if (enabledKeybase.length === 0) {
      logger.info("keybase adapters disabled");
      reportStatus?.("Keybase adapters disabled.");
    }
    for (const account of enabledKeybase) {
      const key = adapterKey("keybase", account.id);
      logger.debug({ identityId: account.id }, "keybase adapter enabled");
      const base = createKeybaseAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledDiscourse = config.discourseAccounts.filter((account) => account.enabled !== false);
    if (enabledDiscourse.length === 0) {
      logger.info("discourse adapters disabled");
      reportStatus?.("Discourse adapters disabled.");
    }
    for (const account of enabledDiscourse) {
      const key = adapterKey("discourse", account.id);
      logger.debug({ identityId: account.id }, "discourse adapter enabled");
      const base = createDiscourseAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledGitter = config.gitterAccounts.filter((account) => account.enabled !== false);
    if (enabledGitter.length === 0) {
      logger.info("gitter adapters disabled");
      reportStatus?.("Gitter adapters disabled.");
    }
    for (const account of enabledGitter) {
      const key = adapterKey("gitter", account.id);
      logger.debug({ identityId: account.id }, "gitter adapter enabled");
      const base = createGitterAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledThreema = config.threemaAccounts.filter((account) => account.enabled !== false);
    if (enabledThreema.length === 0) {
      logger.info("threema adapters disabled");
      reportStatus?.("Threema adapters disabled.");
    }
    for (const account of enabledThreema) {
      const key = adapterKey("threema", account.id);
      logger.debug({ identityId: account.id }, "threema adapter enabled");
      const base = createThreemaAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledNostr = config.nostrAccounts.filter((account) => account.enabled !== false);
    if (enabledNostr.length === 0) {
      logger.info("nostr adapters disabled");
      reportStatus?.("Nostr adapters disabled.");
    }
    for (const account of enabledNostr) {
      const key = adapterKey("nostr", account.id);
      logger.debug({ identityId: account.id }, "nostr adapter enabled");
      const base = createNostrAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledMumble = config.mumbleAccounts.filter((account) => account.enabled !== false);
    if (enabledMumble.length === 0) {
      logger.info("mumble adapters disabled");
      reportStatus?.("Mumble adapters disabled.");
    }
    for (const account of enabledMumble) {
      const key = adapterKey("mumble", account.id);
      logger.debug({ identityId: account.id }, "mumble adapter enabled");
      const base = createMumbleAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledNextcloudTalk = config.nextcloudtalkAccounts.filter((account) => account.enabled !== false);
    if (enabledNextcloudTalk.length === 0) {
      logger.info("nextcloudtalk adapters disabled");
      reportStatus?.("Nextcloud Talk adapters disabled.");
    }
    for (const account of enabledNextcloudTalk) {
      const key = adapterKey("nextcloudtalk", account.id);
      logger.debug({ identityId: account.id }, "nextcloudtalk adapter enabled");
      const base = createNextcloudTalkAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledRocketChat = config.rocketchatAccounts.filter((account) => account.enabled !== false);
    if (enabledRocketChat.length === 0) {
      logger.info("rocketchat adapters disabled");
      reportStatus?.("Rocket.Chat adapters disabled.");
    }
    for (const account of enabledRocketChat) {
      const key = adapterKey("rocketchat", account.id);
      logger.debug({ identityId: account.id }, "rocketchat adapter enabled");
      const base = createRocketChatAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledNtfy = config.ntfyAccounts.filter((account) => account.enabled !== false);
    if (enabledNtfy.length === 0) {
      logger.info("ntfy adapters disabled");
      reportStatus?.("Ntfy adapters disabled.");
    }
    for (const account of enabledNtfy) {
      const key = adapterKey("ntfy", account.id);
      logger.debug({ identityId: account.id }, "ntfy adapter enabled");
      const base = createNtfyAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledGotify = config.gotifyAccounts.filter((account) => account.enabled !== false);
    if (enabledGotify.length === 0) {
      logger.info("gotify adapters disabled");
      reportStatus?.("Gotify adapters disabled.");
    }
    for (const account of enabledGotify) {
      const key = adapterKey("gotify", account.id);
      logger.debug({ identityId: account.id }, "gotify adapter enabled");
      const base = createGotifyAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledPumble = config.pumbleAccounts.filter((account) => account.enabled !== false);
    if (enabledPumble.length === 0) {
      logger.info("pumble adapters disabled");
      reportStatus?.("Pumble adapters disabled.");
    }
    for (const account of enabledPumble) {
      const key = adapterKey("pumble", account.id);
      logger.debug({ identityId: account.id }, "pumble adapter enabled");
      const base = createPumbleAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledFlock = config.flockAccounts.filter((account) => account.enabled !== false);
    if (enabledFlock.length === 0) {
      logger.info("flock adapters disabled");
      reportStatus?.("Flock adapters disabled.");
    }
    for (const account of enabledFlock) {
      const key = adapterKey("flock", account.id);
      logger.debug({ identityId: account.id }, "flock adapter enabled");
      const base = createFlockAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledTwist = config.twistAccounts.filter((account) => account.enabled !== false);
    if (enabledTwist.length === 0) {
      logger.info("twist adapters disabled");
      reportStatus?.("Twist adapters disabled.");
    }
    for (const account of enabledTwist) {
      const key = adapterKey("twist", account.id);
      logger.debug({ identityId: account.id }, "twist adapter enabled");
      const base = createTwistAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledDingTalk = config.dingtalkAccounts.filter((account) => account.enabled !== false);
    if (enabledDingTalk.length === 0) {
      logger.info("dingtalk adapters disabled");
      reportStatus?.("DingTalk adapters disabled.");
    }
    for (const account of enabledDingTalk) {
      const key = adapterKey("dingtalk", account.id);
      logger.debug({ identityId: account.id }, "dingtalk adapter enabled");
      const base = createDingTalkAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }

    const enabledZalo = config.zaloAccounts.filter((account) => account.enabled !== false);
    if (enabledZalo.length === 0) {
      logger.info("zalo adapters disabled");
      reportStatus?.("Zalo adapters disabled.");
    }
    for (const account of enabledZalo) {
      const key = adapterKey("zalo", account.id);
      logger.debug({ identityId: account.id }, "zalo adapter enabled");
      const base = createZaloAdapter(account, config, logger, handleInbound);
      adapters.set(key, { ...base, key });
    }
  }

  const keyForSession = (directory: string, sessionID: string) => `${directory}::${sessionID}`;

  const sessionQueue = new Map<string, Promise<void>>();
  const activeRuns = new Map<string, RunState>();
  const sessionModels = new Map<string, ModelRef>();
  const typingLoops = new Map<string, NodeJS.Timeout>();

  const formatPeer = (_channel: ChannelName, peerId: string) => peerId;

  const normalizeDirectory = (input: string) => {
    const trimmed = input.trim();
    if (!trimmed) return "";
    const unified = trimmed.replace(/\\/g, "/");
    const withoutTrailing = unified.replace(/\/+$/, "");
    const normalized = withoutTrailing || "/";
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  };

  const workspaceRootNormalized = normalizeDirectory(workspaceRoot);

  const isWithinWorkspaceRoot = (candidate: string) => {
    const resolved = resolve(candidate || workspaceRoot);
    const relativePath = relative(workspaceRoot, resolved);
    if (!relativePath) return true;
    if (relativePath === ".") return true;
    if (relativePath.startsWith("..") || isAbsolute(relativePath)) return false;
    const boundary = workspaceRoot.endsWith(sep) ? workspaceRoot : `${workspaceRoot}${sep}`;
    return resolved === workspaceRoot || resolved.startsWith(boundary);
  };

  const resolveScopedDirectory = (input: string): { ok: true; directory: string } | { ok: false; error: string } => {
    const trimmed = input.trim();
    if (!trimmed) return { ok: false, error: "Directory is required." };
    const resolved = resolve(isAbsolute(trimmed) ? trimmed : join(workspaceRoot, trimmed));
    if (!isWithinWorkspaceRoot(resolved)) {
      return {
        ok: false,
        error: `Directory must stay within workspace root: ${workspaceRootNormalized}`,
      };
    }
    return { ok: true, directory: normalizeDirectory(resolved) };
  };

  const formatModelLabel = (model?: ModelRef) =>
    model ? `${model.providerID}/${model.modelID}` : null;

  const extractModelRef = (info: unknown): ModelRef | null => {
    if (!info || typeof info !== "object") return null;
    const record = info as { role?: unknown; model?: unknown };
    if (record.role !== "user") return null;
    if (!record.model || typeof record.model !== "object") return null;
    const model = record.model as { providerID?: unknown; modelID?: unknown };
    if (typeof model.providerID !== "string" || typeof model.modelID !== "string") return null;
    return { providerID: model.providerID, modelID: model.modelID };
  };

  const reportThinking = (run: RunState) => {
    if (!reportStatus) return;
    const modelLabel = formatModelLabel(sessionModels.get(run.key));
    const nextLabel = modelLabel ? `Thinking (${modelLabel})` : "Thinking...";
    if (run.thinkingLabel === nextLabel && run.thinkingActive) return;
    run.thinkingLabel = nextLabel;
    run.thinkingActive = true;
    reportStatus(
      `[${CHANNEL_LABELS[run.channel]}/${run.identityId}] ${formatPeer(run.channel, run.peerId)} ${nextLabel}`,
    );
  };

  const reportDone = (run: RunState) => {
    if (!reportStatus || !run.thinkingActive) return;
    const modelLabel = formatModelLabel(sessionModels.get(run.key));
    const suffix = modelLabel ? ` (${modelLabel})` : "";
    reportStatus(`[${CHANNEL_LABELS[run.channel]}/${run.identityId}] ${formatPeer(run.channel, run.peerId)} Done${suffix}`);
    run.thinkingActive = false;
  };

  const startTyping = (run: RunState) => {
    const adapter = adapters.get(run.adapterKey);
    if (!adapter?.sendTyping) return;
    if (typingLoops.has(run.key)) return;
    const sendTyping = async () => {
      try {
        await adapter.sendTyping?.(run.peerId);
      } catch (error) {
        logger.warn({ error, channel: run.channel, identityId: run.identityId }, "typing update failed");
      }
    };
    void sendTyping();
    const timer = setInterval(sendTyping, TYPING_INTERVAL_MS);
    typingLoops.set(run.key, timer);
  };

  const stopTyping = (key: string) => {
    const timer = typingLoops.get(key);
    if (!timer) return;
    clearInterval(timer);
    typingLoops.delete(key);
  };

  let opencodeHealthy = false;
  let opencodeVersion: string | undefined;

  const HEALTH_SLOW_INTERVAL_MS = 30_000;
  const HEALTH_FAST_INTERVAL_MS = 1_000;
  let healthIntervalMs = HEALTH_FAST_INTERVAL_MS;
  let healthTimer: NodeJS.Timeout | null = null;

  async function refreshHealth() {
    try {
      const health = await rootClient.global.health();
      opencodeHealthy = Boolean((health as { healthy?: boolean }).healthy);
      opencodeVersion = (health as { version?: string }).version;
    } catch (error) {
      logger.warn({ error }, "failed to reach opencode health");
      opencodeHealthy = false;
    }

    // After initial startup, switch to a slower poll once OpenCode is healthy.
    if (opencodeHealthy && healthIntervalMs !== HEALTH_SLOW_INTERVAL_MS) {
      healthIntervalMs = HEALTH_SLOW_INTERVAL_MS;
      if (healthTimer) {
        clearInterval(healthTimer);
      }
      healthTimer = setInterval(refreshHealth, healthIntervalMs);
    }
  }

  await refreshHealth();
  healthTimer = setInterval(refreshHealth, healthIntervalMs);

  // Mutable runtime state for groups (persisted to config file)
  let groupsEnabled = config.groupsEnabled;

  const startOfToday = (now: number) => {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  };

  let activityDayStart = startOfToday(Date.now());
  let inboundToday = 0;
  let outboundToday = 0;
  let lastInboundAt: number | undefined;
  let lastOutboundAt: number | undefined;

  const ensureActivityDay = (now: number) => {
    const nextDayStart = startOfToday(now);
    if (nextDayStart === activityDayStart) return;
    activityDayStart = nextDayStart;
    inboundToday = 0;
    outboundToday = 0;
  };

  const recordInboundActivity = (now: number) => {
    ensureActivityDay(now);
    inboundToday += 1;
    lastInboundAt = now;
  };

  const recordOutboundActivity = (now: number) => {
    ensureActivityDay(now);
    outboundToday += 1;
    lastOutboundAt = now;
  };

  await loadMessagingAgentConfig();

  const outboundMediaMaxBytesRaw = Number.parseInt(process.env.OPENCODE_ROUTER_MAX_MEDIA_BYTES ?? "", 10);
  const outboundMediaMaxBytes =
    Number.isFinite(outboundMediaMaxBytesRaw) && outboundMediaMaxBytesRaw > 0
      ? outboundMediaMaxBytesRaw
      : 50 * 1024 * 1024;

  const resolveOutboundParts = async (
    baseDirectory: string,
    input: { text?: string; parts?: unknown },
  ): Promise<OutboundMessagePart[]> => {
    const normalized = normalizeOutboundParts(input);
    if (normalized.length === 0) {
      const error = new Error("text or parts is required") as Error & { status?: number };
      error.status = 400;
      throw error;
    }

    const resolved: OutboundMessagePart[] = [];
    for (const part of normalized) {
      if (part.type === "text") {
        resolved.push(part);
        continue;
      }

      const file = await mediaStore.resolveOutboundFile({
        filePath: part.filePath,
        baseDirectory,
        maxBytes: outboundMediaMaxBytes,
      });
      resolved.push({
        ...part,
        filePath: file.filePath,
        ...(part.filename ? {} : { filename: file.filename }),
      });
    }

    return resolved;
  };

  const deliverParts = async (
    channel: ChannelName,
    identityId: string,
    peerId: string,
    parts: OutboundMessagePart[],
    options: { kind?: OutboundKind; display?: boolean } = {},
  ): Promise<MessageDeliveryResult> => {
    const adapter = adapters.get(adapterKey(channel, identityId));
    if (!adapter) {
      return {
        attemptedParts: parts.length,
        sentParts: 0,
        partResults: parts.map((part, index) => ({
          index,
          type: part.type,
          sent: false,
          error: "Adapter not running",
          code: "not_found",
          retryable: false,
        })),
      };
    }

    const kind = options.kind ?? "system";
    if (options.display !== false) {
      for (const part of parts) {
        const preview =
          part.type === "text"
            ? truncateText(part.text, 240)
            : `[${part.type}] ${part.filename || part.filePath}`;
        reporter?.onOutbound?.({ channel, identityId, peerId, text: preview, kind });
      }
    }

    recordOutboundActivity(Date.now());

    if (adapter.sendMessage) {
      try {
        return await adapter.sendMessage(peerId, { parts });
      } catch (error) {
        const classified = classifyDeliveryError(error);
        return {
          attemptedParts: parts.length,
          sentParts: 0,
          partResults: parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            error: classified.message,
            code: classified.code,
            retryable: classified.retryable,
          })),
        };
      }
    }

    const partResults: MessageDeliveryResult["partResults"] = [];
    let sentParts = 0;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      try {
        if (part.type === "text") {
          const chunks = chunkText(part.text, adapter.maxTextLength);
          for (const chunk of chunks) {
            await adapter.sendText(peerId, chunk);
          }
        } else if (adapter.sendFile) {
          await adapter.sendFile(peerId, part.filePath, part.caption);
        } else {
          throw new Error(`Adapter does not support ${part.type} media`);
        }

        sentParts += 1;
        partResults.push({ index, type: part.type, sent: true });
      } catch (error) {
        const classified = classifyDeliveryError(error);
        partResults.push({
          index,
          type: part.type,
          sent: false,
          error: classified.message,
          code: classified.code,
          retryable: classified.retryable,
        });
      }
    }

    return {
      attemptedParts: parts.length,
      sentParts,
      partResults,
    };
  };

  let stopHealthServer: (() => void) | null = null;
  if (!deps.disableHealthServer && config.healthPort) {
    stopHealthServer = await startHealthServer(
      config.healthPort,
      (): HealthSnapshot => ({
        ok: opencodeHealthy,
        opencode: {
          url: config.opencodeUrl,
          healthy: opencodeHealthy,
          version: opencodeVersion,
        },
        channels: {
          telegram: Array.from(adapters.keys()).some((key) => key.startsWith("telegram:")),
          whatsapp: Array.from(adapters.keys()).some((key) => key.startsWith("whatsapp:")),
          discord: Array.from(adapters.keys()).some((key) => key.startsWith("discord:")),
          matrix: Array.from(adapters.keys()).some((key) => key.startsWith("matrix:")),
          email: Array.from(adapters.keys()).some((key) => key.startsWith("email:")),
          webhooks: Array.from(adapters.keys()).some((key) => key.startsWith("webhooks:")),
          signal: Array.from(adapters.keys()).some((key) => key.startsWith("signal:")),
          teams: Array.from(adapters.keys()).some((key) => key.startsWith("teams:")),
          mattermost: Array.from(adapters.keys()).some((key) => key.startsWith("mattermost:")),
          googlechat: Array.from(adapters.keys()).some((key) => key.startsWith("googlechat:")),
          webex: Array.from(adapters.keys()).some((key) => key.startsWith("webex:")),
          feishu: Array.from(adapters.keys()).some((key) => key.startsWith("feishu:")),
          zulip: Array.from(adapters.keys()).some((key) => key.startsWith("zulip:")),
          line: Array.from(adapters.keys()).some((key) => key.startsWith("line:")),
          viber: Array.from(adapters.keys()).some((key) => key.startsWith("viber:")),
          facebook: Array.from(adapters.keys()).some((key) => key.startsWith("facebook:")),
          mastodon: Array.from(adapters.keys()).some((key) => key.startsWith("mastodon:")),
          bluesky: Array.from(adapters.keys()).some((key) => key.startsWith("bluesky:")),
          reddit: Array.from(adapters.keys()).some((key) => key.startsWith("reddit:")),
          linkedin: Array.from(adapters.keys()).some((key) => key.startsWith("linkedin:")),
          twitch: Array.from(adapters.keys()).some((key) => key.startsWith("twitch:")),
          irc: Array.from(adapters.keys()).some((key) => key.startsWith("irc:")),
          xmpp: Array.from(adapters.keys()).some((key) => key.startsWith("xmpp:")),
          guilded: Array.from(adapters.keys()).some((key) => key.startsWith("guilded:")),
          revolt: Array.from(adapters.keys()).some((key) => key.startsWith("revolt:")),
          keybase: Array.from(adapters.keys()).some((key) => key.startsWith("keybase:")),
          discourse: Array.from(adapters.keys()).some((key) => key.startsWith("discourse:")),
          gitter: Array.from(adapters.keys()).some((key) => key.startsWith("gitter:")),
          threema: Array.from(adapters.keys()).some((key) => key.startsWith("threema:")),
          nostr: Array.from(adapters.keys()).some((key) => key.startsWith("nostr:")),
          mumble: Array.from(adapters.keys()).some((key) => key.startsWith("mumble:")),
          nextcloudtalk: Array.from(adapters.keys()).some((key) => key.startsWith("nextcloudtalk:")),
          rocketchat: Array.from(adapters.keys()).some((key) => key.startsWith("rocketchat:")),
          ntfy: Array.from(adapters.keys()).some((key) => key.startsWith("ntfy:")),
          gotify: Array.from(adapters.keys()).some((key) => key.startsWith("gotify:")),
          pumble: Array.from(adapters.keys()).some((key) => key.startsWith("pumble:")),
          flock: Array.from(adapters.keys()).some((key) => key.startsWith("flock:")),
          twist: Array.from(adapters.keys()).some((key) => key.startsWith("twist:")),
          dingtalk: Array.from(adapters.keys()).some((key) => key.startsWith("dingtalk:")),
          zalo: Array.from(adapters.keys()).some((key) => key.startsWith("zalo:")),
          slack: Array.from(adapters.keys()).some((key) => key.startsWith("slack:")),
        },
        config: {
          groupsEnabled,
        },
        activity: {
          dayStart: activityDayStart,
          inboundToday,
          outboundToday,
          ...(typeof lastInboundAt === "number" ? { lastInboundAt } : {}),
          ...(typeof lastOutboundAt === "number" ? { lastOutboundAt } : {}),
          ...(typeof lastInboundAt === "number" || typeof lastOutboundAt === "number"
            ? { lastMessageAt: Math.max(lastInboundAt ?? 0, lastOutboundAt ?? 0) }
            : {}),
        },
        agent: {
          scope: "workspace",
          path: latestAgentConfig.filePath,
          loaded: latestAgentConfig.loaded,
          ...(latestAgentConfig.selectedAgent ? { selected: latestAgentConfig.selectedAgent } : {}),
        },
      }),
      logger,
      {
        getGroupsEnabled: () => groupsEnabled,
        setGroupsEnabled: async (enabled: boolean) => {
          groupsEnabled = enabled;
          // Also update config so adapters see the change
          (config as any).groupsEnabled = enabled;
          
          // Persist to config file
          const { config: current } = readConfigFile(config.configPath);
          const next: OpenCodeRouterConfigFile = {
            ...current,
            groupsEnabled: enabled,
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          
          logger.info({ groupsEnabled: enabled }, "groups config updated");
          return { groupsEnabled: enabled };
        },

        listTelegramIdentities: async () => {
          return {
            items: config.telegramBots.map((bot) => ({
              id: bot.id,
              enabled: bot.enabled !== false,
              running: adapters.has(adapterKey("telegram", bot.id)),
              access: normalizeTelegramAccess((bot as any).access),
              pairingRequired: normalizeTelegramAccess((bot as any).access) === "private",
            })),
          };
        },
        upsertTelegramIdentity: async (input: {
          id?: string;
          token: string;
          enabled?: boolean;
          directory?: string;
          access?: "public" | "private";
          pairingCodeHash?: string;
        }) => {
          const token = input.token?.trim() ?? "";
          if (!token) throw new Error("token is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const requestedAccess =
            typeof input.access === "string" && input.access.trim() ? normalizeTelegramAccess(input.access) : undefined;
          const requestedPairingCodeHash = normalizePairingCodeHash(input.pairingCodeHash);

          // Persist to config file.
          const { config: current } = readConfigFile(config.configPath);
          const telegram = current.channels?.telegram;
          const bots = Array.isArray((telegram as any)?.bots) ? (((telegram as any).bots as unknown[]) ?? []) : [];
          const nextBots: any[] = [];
          let found = false;
          for (const entry of bots) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextBots.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            const existingAccess = normalizeTelegramAccess(record.access);
            const existingPairingCodeHash = normalizePairingCodeHash(record.pairingCodeHash);
            const access = requestedAccess ?? existingAccess;
            const pairingCodeHash = access === "private" ? requestedPairingCodeHash || existingPairingCodeHash : "";
            if (access === "private" && !pairingCodeHash) {
              throw new Error("pairingCodeHash is required when Telegram access is private");
            }
            nextBots.push({
              id,
              token,
              enabled,
              ...(directory ? { directory } : {}),
              access,
              ...(access === "private" ? { pairingCodeHash } : {}),
            });
          }
          if (!found) {
            const access = requestedAccess ?? "public";
            const pairingCodeHash = access === "private" ? requestedPairingCodeHash : "";
            if (access === "private" && !pairingCodeHash) {
              throw new Error("pairingCodeHash is required when Telegram access is private");
            }
            nextBots.push({
              id,
              token,
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
              access,
              ...(access === "private" ? { pairingCodeHash } : {}),
            });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              telegram: {
                ...(current.channels?.telegram ?? {}),
                enabled: true,
                bots: nextBots,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          // Update runtime identity list.
          const existingIdx = config.telegramBots.findIndex((bot) => bot.id === id);
          let runtimeAccess: "public" | "private" = requestedAccess ?? "public";
          let runtimePairingCodeHash = requestedPairingCodeHash;
          if (existingIdx >= 0) {
            const prev = config.telegramBots[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            const prevAccess = normalizeTelegramAccess((prev as any)?.access);
            const prevPairingCodeHash = normalizePairingCodeHash((prev as any)?.pairingCodeHash);
            runtimeAccess = requestedAccess ?? prevAccess;
            runtimePairingCodeHash = runtimeAccess === "private" ? requestedPairingCodeHash || prevPairingCodeHash : "";
            if (runtimeAccess === "private" && !runtimePairingCodeHash) {
              throw new Error("pairingCodeHash is required when Telegram access is private");
            }
            config.telegramBots[existingIdx] = {
              id,
              token,
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
              access: runtimeAccess,
              ...(runtimeAccess === "private" ? { pairingCodeHash: runtimePairingCodeHash } : {}),
            };
          } else {
            runtimeAccess = requestedAccess ?? "public";
            runtimePairingCodeHash = runtimeAccess === "private" ? requestedPairingCodeHash : "";
            if (runtimeAccess === "private" && !runtimePairingCodeHash) {
              throw new Error("pairingCodeHash is required when Telegram access is private");
            }
            config.telegramBots.push({
              id,
              token,
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
              access: runtimeAccess,
              ...(runtimeAccess === "private" ? { pairingCodeHash: runtimePairingCodeHash } : {}),
            });
          }

          // Start/stop adapter.
          const key = adapterKey("telegram", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "telegram", identityId: id }, "failed to stop telegram adapter");
              }
              adapters.delete(key);
            }
            return {
              id,
              enabled: false,
              access: runtimeAccess,
              pairingRequired: runtimeAccess === "private",
              applied: true,
            };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "telegram", identityId: id }, "failed to stop existing telegram adapter");
            }
            adapters.delete(key);
          }
          const base = createTelegramAdapter(
            {
              id,
              token,
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
              access: runtimeAccess,
              ...(runtimeAccess === "private" && runtimePairingCodeHash
                ? { pairingCodeHash: runtimePairingCodeHash }
                : {}),
            },
            config,
            logger,
            handleInbound,
            mediaStore,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "telegram", identityId: id }, "telegram adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return {
              id,
              enabled: true,
              access: runtimeAccess,
              pairingRequired: runtimeAccess === "private",
              applied: false,
              starting: true,
            };
          }
          if (startResult.status === "error") {
            return {
              id,
              enabled: true,
              access: runtimeAccess,
              pairingRequired: runtimeAccess === "private",
              applied: false,
              error: String(startResult.error),
            };
          }
          return {
            id,
            enabled: true,
            access: runtimeAccess,
            pairingRequired: runtimeAccess === "private",
            applied: true,
          };
        },
        deleteTelegramIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const telegram = current.channels?.telegram;
          const bots = Array.isArray((telegram as any)?.bots) ? (((telegram as any).bots as unknown[]) ?? []) : [];
          const nextBots: any[] = [];
          let deleted = false;
          for (const entry of bots) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextBots.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              telegram: {
                ...(current.channels?.telegram ?? {}),
                bots: nextBots,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.telegramBots.splice(
            0,
            config.telegramBots.length,
            ...config.telegramBots.filter((bot) => bot.id !== id),
          );

          const key = adapterKey("telegram", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "telegram", identityId: id }, "failed to stop telegram adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listSlackIdentities: async () => {
          return {
            items: config.slackApps.map((app) => ({
              id: app.id,
              enabled: app.enabled !== false,
              running: adapters.has(adapterKey("slack", app.id)),
            })),
          };
        },
        upsertSlackIdentity: async (input: { id?: string; botToken: string; appToken: string; enabled?: boolean; directory?: string }) => {
          const botToken = input.botToken?.trim() ?? "";
          const appToken = input.appToken?.trim() ?? "";
          if (!botToken || !appToken) throw new Error("botToken and appToken are required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const slack = current.channels?.slack;
          const apps = Array.isArray((slack as any)?.apps) ? (((slack as any).apps as unknown[]) ?? []) : [];
          const nextApps: any[] = [];
          let found = false;
          for (const entry of apps) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextApps.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextApps.push({ id, botToken, appToken, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextApps.push({ id, botToken, appToken, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              slack: {
                ...(current.channels?.slack ?? {}),
                enabled: true,
                apps: nextApps,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.slackApps.findIndex((app) => app.id === id);
          if (existingIdx >= 0) {
            const prev = config.slackApps[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.slackApps[existingIdx] = {
              id,
              botToken,
              appToken,
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.slackApps.push({ id, botToken, appToken, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("slack", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "slack", identityId: id }, "failed to stop slack adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "slack", identityId: id }, "failed to stop existing slack adapter");
            }
            adapters.delete(key);
          }
          const base = createSlackAdapter(
            { id, botToken, appToken, enabled, ...(directoryInput ? { directory: directoryInput } : {}) },
            config,
            logger,
            handleInbound,
            undefined,
            mediaStore,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "slack", identityId: id }, "slack adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteSlackIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const slack = current.channels?.slack;
          const apps = Array.isArray((slack as any)?.apps) ? (((slack as any).apps as unknown[]) ?? []) : [];
          const nextApps: any[] = [];
          let deleted = false;
          for (const entry of apps) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextApps.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              slack: {
                ...(current.channels?.slack ?? {}),
                apps: nextApps,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.slackApps.splice(0, config.slackApps.length, ...config.slackApps.filter((app) => app.id !== id));

          const key = adapterKey("slack", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "slack", identityId: id }, "failed to stop slack adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listWhatsAppIdentities: async () => {
          return {
            items: config.whatsappAccounts.map((account) => ({
              ...(() => {
                const key = adapterKey("whatsapp", account.id);
                const adapter = adapters.get(key);
                const runtime = adapter?.getRuntimeStatus?.() ?? {};
                const qrCodeRaw = runtime.qrCode;
                const connectedRaw = runtime.connected;
                return {
                  id: account.id,
                  enabled: account.enabled !== false,
                  running: adapters.has(key),
                  connected: connectedRaw === true,
                  qrCode: typeof qrCodeRaw === "string" && qrCodeRaw.trim() ? qrCodeRaw.trim() : undefined,
                };
              })(),
            })),
          };
        },
        upsertWhatsAppIdentity: async (input: { id?: string; enabled?: boolean; directory?: string; authDir?: string }) => {
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const authDirInput = typeof input.authDir === "string" ? input.authDir.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const whatsapp = current.channels?.whatsapp;
          const accounts = Array.isArray((whatsapp as any)?.accounts) ? (((whatsapp as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const existingAuthDir = typeof record.authDir === "string" ? record.authDir.trim() : "";
            const directory = directoryInput || existingDirectory;
            const authDir = authDirInput || existingAuthDir;
            nextAccounts.push({
              id,
              enabled,
              ...(directory ? { directory } : {}),
              ...(authDir ? { authDir } : {}),
            });
          }
          if (!found) {
            nextAccounts.push({
              id,
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
              ...(authDirInput ? { authDir: authDirInput } : {}),
            });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              whatsapp: {
                ...(current.channels?.whatsapp ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.whatsappAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.whatsappAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            const nextAuthDir = authDirInput || (prev as any)?.authDir || undefined;
            config.whatsappAccounts[existingIdx] = {
              id,
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
              ...(nextAuthDir ? { authDir: String(nextAuthDir).trim() } : {}),
            };
          } else {
            config.whatsappAccounts.push({
              id,
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
              ...(authDirInput ? { authDir: authDirInput } : {}),
            });
          }

          const key = adapterKey("whatsapp", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "whatsapp", identityId: id }, "failed to stop whatsapp adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "whatsapp", identityId: id }, "failed to stop existing whatsapp adapter");
            }
            adapters.delete(key);
          }
          const base = createWhatsAppAdapter(
            { id, enabled, ...(directoryInput ? { directory: directoryInput } : {}), ...(authDirInput ? { authDir: authDirInput } : {}) },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "whatsapp", identityId: id }, "whatsapp adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteWhatsAppIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const whatsapp = current.channels?.whatsapp;
          const accounts = Array.isArray((whatsapp as any)?.accounts) ? (((whatsapp as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              whatsapp: {
                ...(current.channels?.whatsapp ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.whatsappAccounts.splice(0, config.whatsappAccounts.length, ...config.whatsappAccounts.filter((account) => account.id !== id));

          const key = adapterKey("whatsapp", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "whatsapp", identityId: id }, "failed to stop whatsapp adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listDiscordIdentities: async () => {
          return {
            items: config.discordBots.map((bot) => ({
              id: bot.id,
              enabled: bot.enabled !== false,
              running: adapters.has(adapterKey("discord", bot.id)),
            })),
          };
        },
        upsertDiscordIdentity: async (input: { id?: string; token: string; enabled?: boolean; directory?: string }) => {
          const token = input.token?.trim() ?? "";
          if (!token) throw new Error("token is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const discord = current.channels?.discord;
          const bots = Array.isArray((discord as any)?.bots) ? (((discord as any).bots as unknown[]) ?? []) : [];
          const nextBots: any[] = [];
          let found = false;
          for (const entry of bots) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextBots.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextBots.push({ id, token, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextBots.push({ id, token, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              discord: {
                ...(current.channels?.discord ?? {}),
                enabled: true,
                bots: nextBots,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.discordBots.findIndex((bot) => bot.id === id);
          if (existingIdx >= 0) {
            const prev = config.discordBots[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.discordBots[existingIdx] = {
              id,
              token,
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.discordBots.push({ id, token, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("discord", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "discord", identityId: id }, "failed to stop discord adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "discord", identityId: id }, "failed to stop existing discord adapter");
            }
            adapters.delete(key);
          }
          const base = createDiscordAdapter(
            { id, token, enabled, ...(directoryInput ? { directory: directoryInput } : {}) },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "discord", identityId: id }, "discord adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteDiscordIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const discord = current.channels?.discord;
          const bots = Array.isArray((discord as any)?.bots) ? (((discord as any).bots as unknown[]) ?? []) : [];
          const nextBots: any[] = [];
          let deleted = false;
          for (const entry of bots) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextBots.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              discord: {
                ...(current.channels?.discord ?? {}),
                bots: nextBots,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.discordBots.splice(0, config.discordBots.length, ...config.discordBots.filter((bot) => bot.id !== id));

          const key = adapterKey("discord", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "discord", identityId: id }, "failed to stop discord adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listMatrixIdentities: async () => {
          return {
            items: config.matrixAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("matrix", account.id)),
            })),
          };
        },
        upsertMatrixIdentity: async (input: {
          id?: string;
          homeserverUrl: string;
          accessToken: string;
          userId?: string;
          enabled?: boolean;
          directory?: string;
        }) => {
          const homeserverUrl = input.homeserverUrl?.trim() ?? "";
          const accessToken = input.accessToken?.trim() ?? "";
          if (!homeserverUrl || !accessToken) throw new Error("homeserverUrl and accessToken are required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const userIdInput = typeof input.userId === "string" ? input.userId.trim() : "";
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const matrix = current.channels?.matrix;
          const accounts = Array.isArray((matrix as any)?.accounts) ? (((matrix as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingUserId = typeof record.userId === "string" ? record.userId.trim() : "";
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const userId = userIdInput || existingUserId;
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({
              id,
              homeserverUrl,
              accessToken,
              ...(userId ? { userId } : {}),
              enabled,
              ...(directory ? { directory } : {}),
            });
          }
          if (!found) {
            nextAccounts.push({
              id,
              homeserverUrl,
              accessToken,
              ...(userIdInput ? { userId: userIdInput } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              matrix: {
                ...(current.channels?.matrix ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.matrixAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.matrixAccounts[existingIdx];
            const nextUserId = userIdInput || (prev as any)?.userId || undefined;
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.matrixAccounts[existingIdx] = {
              id,
              homeserverUrl,
              accessToken,
              ...(nextUserId ? { userId: String(nextUserId).trim() } : {}),
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.matrixAccounts.push({
              id,
              homeserverUrl,
              accessToken,
              ...(userIdInput ? { userId: userIdInput } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const key = adapterKey("matrix", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "matrix", identityId: id }, "failed to stop matrix adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "matrix", identityId: id }, "failed to stop existing matrix adapter");
            }
            adapters.delete(key);
          }
          const base = createMatrixAdapter(
            {
              id,
              homeserverUrl,
              accessToken,
              ...(userIdInput ? { userId: userIdInput } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "matrix", identityId: id }, "matrix adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteMatrixIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const matrix = current.channels?.matrix;
          const accounts = Array.isArray((matrix as any)?.accounts) ? (((matrix as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              matrix: {
                ...(current.channels?.matrix ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.matrixAccounts.splice(0, config.matrixAccounts.length, ...config.matrixAccounts.filter((account) => account.id !== id));

          const key = adapterKey("matrix", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "matrix", identityId: id }, "failed to stop matrix adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listEmailIdentities: async () => {
          return {
            items: config.emailAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("email", account.id)),
            })),
          };
        },
        upsertEmailIdentity: async (input: {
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
          directory?: string;
        }) => {
          const smtpHost = input.smtpHost?.trim() ?? "";
          const smtpPort = Math.trunc(Number(input.smtpPort ?? 0));
          const smtpSecure = input.smtpSecure === true;
          const smtpUser = input.smtpUser?.trim() ?? "";
          const smtpPass = input.smtpPass?.trim() ?? "";
          const fromAddress = input.fromAddress?.trim() ?? "";
          const imapHost = typeof input.imapHost === "string" ? input.imapHost.trim() : "";
          const imapPort = input.imapPort === undefined ? undefined : Math.trunc(Number(input.imapPort));
          const imapSecure = input.imapSecure === true;
          const imapUser = typeof input.imapUser === "string" ? input.imapUser.trim() : "";
          const imapPass = typeof input.imapPass === "string" ? input.imapPass.trim() : "";
          if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) {
            throw new Error("smtpHost, smtpPort, smtpUser, smtpPass, fromAddress are required");
          }
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const email = current.channels?.email;
          const accounts = Array.isArray((email as any)?.accounts) ? (((email as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({
              id,
              smtpHost,
              smtpPort,
              smtpSecure,
              smtpUser,
              smtpPass,
              fromAddress,
              ...(imapHost ? { imapHost } : {}),
              ...(imapPort ? { imapPort } : {}),
              ...(imapHost ? { imapSecure } : {}),
              ...(imapUser ? { imapUser } : {}),
              ...(imapPass ? { imapPass } : {}),
              enabled,
              ...(directory ? { directory } : {}),
            });
          }
          if (!found) {
            nextAccounts.push({
              id,
              smtpHost,
              smtpPort,
              smtpSecure,
              smtpUser,
              smtpPass,
              fromAddress,
              ...(imapHost ? { imapHost } : {}),
              ...(imapPort ? { imapPort } : {}),
              ...(imapHost ? { imapSecure } : {}),
              ...(imapUser ? { imapUser } : {}),
              ...(imapPass ? { imapPass } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              email: {
                ...(current.channels?.email ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.emailAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.emailAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.emailAccounts[existingIdx] = {
              id,
              smtpHost,
              smtpPort,
              smtpSecure,
              smtpUser,
              smtpPass,
              fromAddress,
              ...(imapHost ? { imapHost } : {}),
              ...(imapPort ? { imapPort } : {}),
              ...(imapHost ? { imapSecure } : {}),
              ...(imapUser ? { imapUser } : {}),
              ...(imapPass ? { imapPass } : {}),
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.emailAccounts.push({
              id,
              smtpHost,
              smtpPort,
              smtpSecure,
              smtpUser,
              smtpPass,
              fromAddress,
              ...(imapHost ? { imapHost } : {}),
              ...(imapPort ? { imapPort } : {}),
              ...(imapHost ? { imapSecure } : {}),
              ...(imapUser ? { imapUser } : {}),
              ...(imapPass ? { imapPass } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const key = adapterKey("email", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "email", identityId: id }, "failed to stop email adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "email", identityId: id }, "failed to stop existing email adapter");
            }
            adapters.delete(key);
          }
          const base = createEmailAdapter(
            {
              id,
              smtpHost,
              smtpPort,
              smtpSecure,
              smtpUser,
              smtpPass,
              fromAddress,
              ...(imapHost ? { imapHost } : {}),
              ...(imapPort ? { imapPort } : {}),
              ...(imapHost ? { imapSecure } : {}),
              ...(imapUser ? { imapUser } : {}),
              ...(imapPass ? { imapPass } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "email", identityId: id }, "email adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteEmailIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const email = current.channels?.email;
          const accounts = Array.isArray((email as any)?.accounts) ? (((email as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              email: {
                ...(current.channels?.email ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.emailAccounts.splice(0, config.emailAccounts.length, ...config.emailAccounts.filter((account) => account.id !== id));

          const key = adapterKey("email", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "email", identityId: id }, "failed to stop email adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listWebhooksIdentities: async () => {
          return {
            items: config.webhooksAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("webhooks", account.id)),
            })),
          };
        },
        upsertWebhooksIdentity: async (input: {
          id?: string;
          endpointUrl: string;
          authHeader?: string;
          enabled?: boolean;
          directory?: string;
        }) => {
          const endpointUrl = input.endpointUrl?.trim() ?? "";
          if (!endpointUrl) throw new Error("endpointUrl is required");
          const authHeader = typeof input.authHeader === "string" ? input.authHeader.trim() : "";
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const webhooks = current.channels?.webhooks;
          const accounts = Array.isArray((webhooks as any)?.accounts) ? (((webhooks as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, endpointUrl, ...(authHeader ? { authHeader } : {}), enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, endpointUrl, ...(authHeader ? { authHeader } : {}), enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              webhooks: {
                ...(current.channels?.webhooks ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.webhooksAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.webhooksAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.webhooksAccounts[existingIdx] = {
              id,
              endpointUrl,
              ...(authHeader ? { authHeader } : {}),
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.webhooksAccounts.push({ id, endpointUrl, ...(authHeader ? { authHeader } : {}), enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("webhooks", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "webhooks", identityId: id }, "failed to stop webhooks adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "webhooks", identityId: id }, "failed to stop existing webhooks adapter");
            }
            adapters.delete(key);
          }
          const base = createWebhooksAdapter(
            {
              id,
              endpointUrl,
              ...(authHeader ? { authHeader } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "webhooks", identityId: id }, "webhooks adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteWebhooksIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const webhooks = current.channels?.webhooks;
          const accounts = Array.isArray((webhooks as any)?.accounts) ? (((webhooks as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              webhooks: {
                ...(current.channels?.webhooks ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.webhooksAccounts.splice(
            0,
            config.webhooksAccounts.length,
            ...config.webhooksAccounts.filter((account) => account.id !== id),
          );

          const key = adapterKey("webhooks", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "webhooks", identityId: id }, "failed to stop webhooks adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listSignalIdentities: async () => {
          return {
            items: config.signalAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("signal", account.id)),
            })),
          };
        },
        upsertSignalIdentity: async (input: {
          id?: string;
          endpointUrl: string;
          number: string;
          authToken?: string;
          enabled?: boolean;
          directory?: string;
        }) => {
          const endpointUrl = input.endpointUrl?.trim() ?? "";
          const number = input.number?.trim() ?? "";
          if (!endpointUrl || !number) throw new Error("endpointUrl and number are required");
          const authToken = typeof input.authToken === "string" ? input.authToken.trim() : "";
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const signal = current.channels?.signal;
          const accounts = Array.isArray((signal as any)?.accounts) ? (((signal as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({
              id,
              endpointUrl,
              number,
              ...(authToken ? { authToken } : {}),
              enabled,
              ...(directory ? { directory } : {}),
            });
          }
          if (!found) {
            nextAccounts.push({
              id,
              endpointUrl,
              number,
              ...(authToken ? { authToken } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              signal: {
                ...(current.channels?.signal ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.signalAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.signalAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.signalAccounts[existingIdx] = {
              id,
              endpointUrl,
              number,
              ...(authToken ? { authToken } : {}),
              enabled,
              ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}),
            };
          } else {
            config.signalAccounts.push({
              id,
              endpointUrl,
              number,
              ...(authToken ? { authToken } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            });
          }

          const key = adapterKey("signal", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "signal", identityId: id }, "failed to stop signal adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "signal", identityId: id }, "failed to stop existing signal adapter");
            }
            adapters.delete(key);
          }
          const base = createSignalAdapter(
            {
              id,
              endpointUrl,
              number,
              ...(authToken ? { authToken } : {}),
              enabled,
              ...(directoryInput ? { directory: directoryInput } : {}),
            },
            config,
            logger,
            handleInbound,
          );
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "signal", identityId: id }, "signal adapter start failed");
              adapters.delete(key);
            },
          });

          if (startResult.status === "timeout") {
            return { id, enabled: true, applied: false, starting: true };
          }
          if (startResult.status === "error") {
            return { id, enabled: true, applied: false, error: String(startResult.error) };
          }
          return { id, enabled: true, applied: true };
        },
        deleteSignalIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");

          const { config: current } = readConfigFile(config.configPath);
          const signal = current.channels?.signal;
          const accounts = Array.isArray((signal as any)?.accounts) ? (((signal as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              signal: {
                ...(current.channels?.signal ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          config.signalAccounts.splice(0, config.signalAccounts.length, ...config.signalAccounts.filter((account) => account.id !== id));

          const key = adapterKey("signal", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "signal", identityId: id }, "failed to stop signal adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listTeamsIdentities: async () => {
          return {
            items: config.teamsAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("teams", account.id)),
            })),
          };
        },
        upsertTeamsIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const teams = current.channels?.teams;
          const accounts = Array.isArray((teams as any)?.accounts) ? (((teams as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              teams: {
                ...(current.channels?.teams ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.teamsAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.teamsAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.teamsAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.teamsAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("teams", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "teams", identityId: id }, "failed to stop teams adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "teams", identityId: id }, "failed to stop existing teams adapter");
            }
            adapters.delete(key);
          }
          const base = createTeamsAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "teams", identityId: id }, "teams adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteTeamsIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const teams = current.channels?.teams;
          const accounts = Array.isArray((teams as any)?.accounts) ? (((teams as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              teams: {
                ...(current.channels?.teams ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.teamsAccounts.splice(0, config.teamsAccounts.length, ...config.teamsAccounts.filter((account) => account.id !== id));
          const key = adapterKey("teams", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "teams", identityId: id }, "failed to stop teams adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listMattermostIdentities: async () => {
          return {
            items: config.mattermostAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("mattermost", account.id)),
            })),
          };
        },
        upsertMattermostIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const mattermost = current.channels?.mattermost;
          const accounts = Array.isArray((mattermost as any)?.accounts) ? (((mattermost as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              mattermost: {
                ...(current.channels?.mattermost ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.mattermostAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.mattermostAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.mattermostAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.mattermostAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("mattermost", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "mattermost", identityId: id }, "failed to stop mattermost adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "mattermost", identityId: id }, "failed to stop existing mattermost adapter");
            }
            adapters.delete(key);
          }
          const base = createMattermostAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "mattermost", identityId: id }, "mattermost adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteMattermostIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const mattermost = current.channels?.mattermost;
          const accounts = Array.isArray((mattermost as any)?.accounts) ? (((mattermost as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              mattermost: {
                ...(current.channels?.mattermost ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.mattermostAccounts.splice(0, config.mattermostAccounts.length, ...config.mattermostAccounts.filter((account) => account.id !== id));
          const key = adapterKey("mattermost", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "mattermost", identityId: id }, "failed to stop mattermost adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listGoogleChatIdentities: async () => {
          return {
            items: config.googlechatAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("googlechat", account.id)),
            })),
          };
        },
        upsertGoogleChatIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const googlechat = current.channels?.googlechat;
          const accounts = Array.isArray((googlechat as any)?.accounts) ? (((googlechat as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              googlechat: {
                ...(current.channels?.googlechat ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.googlechatAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.googlechatAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.googlechatAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.googlechatAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("googlechat", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "googlechat", identityId: id }, "failed to stop googlechat adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "googlechat", identityId: id }, "failed to stop existing googlechat adapter");
            }
            adapters.delete(key);
          }
          const base = createGoogleChatAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "googlechat", identityId: id }, "googlechat adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteGoogleChatIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const googlechat = current.channels?.googlechat;
          const accounts = Array.isArray((googlechat as any)?.accounts) ? (((googlechat as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              googlechat: {
                ...(current.channels?.googlechat ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.googlechatAccounts.splice(0, config.googlechatAccounts.length, ...config.googlechatAccounts.filter((account) => account.id !== id));
          const key = adapterKey("googlechat", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "googlechat", identityId: id }, "failed to stop googlechat adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listWebexIdentities: async () => {
          return {
            items: config.webexAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("webex", account.id)),
            })),
          };
        },
        upsertWebexIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const webex = current.channels?.webex;
          const accounts = Array.isArray((webex as any)?.accounts) ? (((webex as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              webex: {
                ...(current.channels?.webex ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.webexAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.webexAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.webexAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.webexAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("webex", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "webex", identityId: id }, "failed to stop webex adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "webex", identityId: id }, "failed to stop existing webex adapter");
            }
            adapters.delete(key);
          }
          const base = createWebexAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "webex", identityId: id }, "webex adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteWebexIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const webex = current.channels?.webex;
          const accounts = Array.isArray((webex as any)?.accounts) ? (((webex as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              webex: {
                ...(current.channels?.webex ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.webexAccounts.splice(0, config.webexAccounts.length, ...config.webexAccounts.filter((account) => account.id !== id));
          const key = adapterKey("webex", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "webex", identityId: id }, "failed to stop webex adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listFeishuIdentities: async () => {
          return {
            items: config.feishuAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("feishu", account.id)),
            })),
          };
        },
        upsertFeishuIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const feishu = current.channels?.feishu;
          const accounts = Array.isArray((feishu as any)?.accounts) ? (((feishu as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              feishu: {
                ...(current.channels?.feishu ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.feishuAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.feishuAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.feishuAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.feishuAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("feishu", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "feishu", identityId: id }, "failed to stop feishu adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "feishu", identityId: id }, "failed to stop existing feishu adapter");
            }
            adapters.delete(key);
          }
          const base = createFeishuAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "feishu", identityId: id }, "feishu adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteFeishuIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const feishu = current.channels?.feishu;
          const accounts = Array.isArray((feishu as any)?.accounts) ? (((feishu as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              feishu: {
                ...(current.channels?.feishu ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.feishuAccounts.splice(0, config.feishuAccounts.length, ...config.feishuAccounts.filter((account) => account.id !== id));
          const key = adapterKey("feishu", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "feishu", identityId: id }, "failed to stop feishu adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listZulipIdentities: async () => {
          return {
            items: config.zulipAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("zulip", account.id)),
            })),
          };
        },
        upsertZulipIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const zulip = current.channels?.zulip;
          const accounts = Array.isArray((zulip as any)?.accounts) ? (((zulip as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              zulip: {
                ...(current.channels?.zulip ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.zulipAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.zulipAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.zulipAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.zulipAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("zulip", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "zulip", identityId: id }, "failed to stop zulip adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "zulip", identityId: id }, "failed to stop existing zulip adapter");
            }
            adapters.delete(key);
          }
          const base = createZulipAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "zulip", identityId: id }, "zulip adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteZulipIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const zulip = current.channels?.zulip;
          const accounts = Array.isArray((zulip as any)?.accounts) ? (((zulip as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              zulip: {
                ...(current.channels?.zulip ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.zulipAccounts.splice(0, config.zulipAccounts.length, ...config.zulipAccounts.filter((account) => account.id !== id));
          const key = adapterKey("zulip", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "zulip", identityId: id }, "failed to stop zulip adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listLineIdentities: async () => {
          return {
            items: config.lineAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("line", account.id)),
            })),
          };
        },
        upsertLineIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const line = current.channels?.line;
          const accounts = Array.isArray((line as any)?.accounts) ? (((line as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              line: {
                ...(current.channels?.line ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.lineAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.lineAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.lineAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.lineAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("line", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "line", identityId: id }, "failed to stop line adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "line", identityId: id }, "failed to stop existing line adapter");
            }
            adapters.delete(key);
          }
          const base = createLineAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "line", identityId: id }, "line adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteLineIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const line = current.channels?.line;
          const accounts = Array.isArray((line as any)?.accounts) ? (((line as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              line: {
                ...(current.channels?.line ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.lineAccounts.splice(0, config.lineAccounts.length, ...config.lineAccounts.filter((account) => account.id !== id));
          const key = adapterKey("line", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "line", identityId: id }, "failed to stop line adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listViberIdentities: async () => {
          return {
            items: config.viberAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("viber", account.id)),
            })),
          };
        },
        upsertViberIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const viber = current.channels?.viber;
          const accounts = Array.isArray((viber as any)?.accounts) ? (((viber as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              viber: {
                ...(current.channels?.viber ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.viberAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.viberAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.viberAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.viberAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("viber", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "viber", identityId: id }, "failed to stop viber adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "viber", identityId: id }, "failed to stop existing viber adapter");
            }
            adapters.delete(key);
          }
          const base = createViberAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "viber", identityId: id }, "viber adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteViberIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const viber = current.channels?.viber;
          const accounts = Array.isArray((viber as any)?.accounts) ? (((viber as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              viber: {
                ...(current.channels?.viber ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.viberAccounts.splice(0, config.viberAccounts.length, ...config.viberAccounts.filter((account) => account.id !== id));
          const key = adapterKey("viber", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "viber", identityId: id }, "failed to stop viber adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listFacebookIdentities: async () => {
          return {
            items: config.facebookAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("facebook", account.id)),
            })),
          };
        },
        upsertFacebookIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const facebook = current.channels?.facebook;
          const accounts = Array.isArray((facebook as any)?.accounts) ? (((facebook as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              facebook: {
                ...(current.channels?.facebook ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.facebookAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.facebookAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.facebookAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.facebookAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("facebook", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "facebook", identityId: id }, "failed to stop facebook adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "facebook", identityId: id }, "failed to stop existing facebook adapter");
            }
            adapters.delete(key);
          }
          const base = createFacebookAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "facebook", identityId: id }, "facebook adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteFacebookIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const facebook = current.channels?.facebook;
          const accounts = Array.isArray((facebook as any)?.accounts) ? (((facebook as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              facebook: {
                ...(current.channels?.facebook ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.facebookAccounts.splice(0, config.facebookAccounts.length, ...config.facebookAccounts.filter((account) => account.id !== id));
          const key = adapterKey("facebook", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "facebook", identityId: id }, "failed to stop facebook adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listMastodonIdentities: async () => {
          return {
            items: config.mastodonAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("mastodon", account.id)),
            })),
          };
        },
        upsertMastodonIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const mastodon = current.channels?.mastodon;
          const accounts = Array.isArray((mastodon as any)?.accounts) ? (((mastodon as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              mastodon: {
                ...(current.channels?.mastodon ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.mastodonAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.mastodonAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.mastodonAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.mastodonAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("mastodon", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "mastodon", identityId: id }, "failed to stop mastodon adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "mastodon", identityId: id }, "failed to stop existing mastodon adapter");
            }
            adapters.delete(key);
          }
          const base = createMastodonAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "mastodon", identityId: id }, "mastodon adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteMastodonIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const mastodon = current.channels?.mastodon;
          const accounts = Array.isArray((mastodon as any)?.accounts) ? (((mastodon as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              mastodon: {
                ...(current.channels?.mastodon ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.mastodonAccounts.splice(0, config.mastodonAccounts.length, ...config.mastodonAccounts.filter((account) => account.id !== id));
          const key = adapterKey("mastodon", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "mastodon", identityId: id }, "failed to stop mastodon adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listBlueskyIdentities: async () => {
          return {
            items: config.blueskyAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("bluesky", account.id)),
            })),
          };
        },
        upsertBlueskyIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const bluesky = current.channels?.bluesky;
          const accounts = Array.isArray((bluesky as any)?.accounts) ? (((bluesky as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              bluesky: {
                ...(current.channels?.bluesky ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.blueskyAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.blueskyAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.blueskyAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.blueskyAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("bluesky", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "bluesky", identityId: id }, "failed to stop bluesky adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "bluesky", identityId: id }, "failed to stop existing bluesky adapter");
            }
            adapters.delete(key);
          }
          const base = createBlueskyAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "bluesky", identityId: id }, "bluesky adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteBlueskyIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const bluesky = current.channels?.bluesky;
          const accounts = Array.isArray((bluesky as any)?.accounts) ? (((bluesky as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              bluesky: {
                ...(current.channels?.bluesky ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.blueskyAccounts.splice(0, config.blueskyAccounts.length, ...config.blueskyAccounts.filter((account) => account.id !== id));
          const key = adapterKey("bluesky", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "bluesky", identityId: id }, "failed to stop bluesky adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listRedditIdentities: async () => {
          return {
            items: config.redditAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("reddit", account.id)),
            })),
          };
        },
        upsertRedditIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const reddit = current.channels?.reddit;
          const accounts = Array.isArray((reddit as any)?.accounts) ? (((reddit as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              reddit: {
                ...(current.channels?.reddit ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.redditAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.redditAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.redditAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.redditAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("reddit", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "reddit", identityId: id }, "failed to stop reddit adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "reddit", identityId: id }, "failed to stop existing reddit adapter");
            }
            adapters.delete(key);
          }
          const base = createRedditAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "reddit", identityId: id }, "reddit adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteRedditIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const reddit = current.channels?.reddit;
          const accounts = Array.isArray((reddit as any)?.accounts) ? (((reddit as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              reddit: {
                ...(current.channels?.reddit ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.redditAccounts.splice(0, config.redditAccounts.length, ...config.redditAccounts.filter((account) => account.id !== id));
          const key = adapterKey("reddit", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "reddit", identityId: id }, "failed to stop reddit adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listLinkedInIdentities: async () => {
          return {
            items: config.linkedinAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("linkedin", account.id)),
            })),
          };
        },
        upsertLinkedInIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const linkedin = current.channels?.linkedin;
          const accounts = Array.isArray((linkedin as any)?.accounts) ? (((linkedin as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              linkedin: {
                ...(current.channels?.linkedin ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.linkedinAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.linkedinAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.linkedinAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.linkedinAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("linkedin", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "linkedin", identityId: id }, "failed to stop linkedin adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "linkedin", identityId: id }, "failed to stop existing linkedin adapter");
            }
            adapters.delete(key);
          }
          const base = createLinkedInAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "linkedin", identityId: id }, "linkedin adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteLinkedInIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const linkedin = current.channels?.linkedin;
          const accounts = Array.isArray((linkedin as any)?.accounts) ? (((linkedin as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              linkedin: {
                ...(current.channels?.linkedin ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.linkedinAccounts.splice(0, config.linkedinAccounts.length, ...config.linkedinAccounts.filter((account) => account.id !== id));
          const key = adapterKey("linkedin", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "linkedin", identityId: id }, "failed to stop linkedin adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listTwitchIdentities: async () => {
          return {
            items: config.twitchAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("twitch", account.id)),
            })),
          };
        },
        upsertTwitchIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";

          const { config: current } = readConfigFile(config.configPath);
          const twitch = current.channels?.twitch;
          const accounts = Array.isArray((twitch as any)?.accounts) ? (((twitch as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) {
            nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              twitch: {
                ...(current.channels?.twitch ?? {}),
                enabled: true,
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;

          const existingIdx = config.twitchAccounts.findIndex((account) => account.id === id);
          if (existingIdx >= 0) {
            const prev = config.twitchAccounts[existingIdx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.twitchAccounts[existingIdx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.twitchAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }

          const key = adapterKey("twitch", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try {
                await existing.stop();
              } catch (error) {
                logger.warn({ error, channel: "twitch", identityId: id }, "failed to stop twitch adapter");
              }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }

          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "twitch", identityId: id }, "failed to stop existing twitch adapter");
            }
            adapters.delete(key);
          }
          const base = createTwitchAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);

          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "twitch", identityId: id }, "twitch adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteTwitchIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const twitch = current.channels?.twitch;
          const accounts = Array.isArray((twitch as any)?.accounts) ? (((twitch as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) {
              deleted = true;
              continue;
            }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = {
            ...current,
            channels: {
              ...current.channels,
              twitch: {
                ...(current.channels?.twitch ?? {}),
                accounts: nextAccounts,
              },
            },
          };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.twitchAccounts.splice(0, config.twitchAccounts.length, ...config.twitchAccounts.filter((account) => account.id !== id));
          const key = adapterKey("twitch", id);
          const existing = adapters.get(key);
          if (existing) {
            try {
              await existing.stop();
            } catch (error) {
              logger.warn({ error, channel: "twitch", identityId: id }, "failed to stop twitch adapter");
            }
            adapters.delete(key);
          }
          return { id, deleted };
        },

        listIrcIdentities: async () => {
          return {
            items: config.ircAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("irc", account.id)),
            })),
          };
        },
        upsertIrcIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const irc = current.channels?.irc;
          const accounts = Array.isArray((irc as any)?.accounts) ? (((irc as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) {
              nextAccounts.push(entry);
              continue;
            }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, irc: { ...(current.channels?.irc ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.ircAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.ircAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.ircAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.ircAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("irc", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) {
              try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "irc", identityId: id }, "failed to stop irc adapter"); }
              adapters.delete(key);
            }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "irc", identityId: id }, "failed to stop existing irc adapter"); }
            adapters.delete(key);
          }
          const base = createIrcAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => {
              logger.error({ error, channel: "irc", identityId: id }, "irc adapter start failed");
              adapters.delete(key);
            },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteIrcIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const irc = current.channels?.irc;
          const accounts = Array.isArray((irc as any)?.accounts) ? (((irc as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, irc: { ...(current.channels?.irc ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.ircAccounts.splice(0, config.ircAccounts.length, ...config.ircAccounts.filter((account) => account.id !== id));
          const key = adapterKey("irc", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "irc", identityId: id }, "failed to stop irc adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listXmppIdentities: async () => {
          return {
            items: config.xmppAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("xmpp", account.id)),
            })),
          };
        },
        upsertXmppIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const xmpp = current.channels?.xmpp;
          const accounts = Array.isArray((xmpp as any)?.accounts) ? (((xmpp as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, xmpp: { ...(current.channels?.xmpp ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.xmppAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.xmppAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.xmppAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.xmppAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("xmpp", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "xmpp", identityId: id }, "failed to stop xmpp adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "xmpp", identityId: id }, "failed to stop existing xmpp adapter"); }
            adapters.delete(key);
          }
          const base = createXmppAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "xmpp", identityId: id }, "xmpp adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteXmppIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const xmpp = current.channels?.xmpp;
          const accounts = Array.isArray((xmpp as any)?.accounts) ? (((xmpp as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, xmpp: { ...(current.channels?.xmpp ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.xmppAccounts.splice(0, config.xmppAccounts.length, ...config.xmppAccounts.filter((account) => account.id !== id));
          const key = adapterKey("xmpp", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "xmpp", identityId: id }, "failed to stop xmpp adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listGuildedIdentities: async () => {
          return {
            items: config.guildedAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("guilded", account.id)),
            })),
          };
        },
        upsertGuildedIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const guilded = current.channels?.guilded;
          const accounts = Array.isArray((guilded as any)?.accounts) ? (((guilded as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, guilded: { ...(current.channels?.guilded ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.guildedAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.guildedAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.guildedAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.guildedAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("guilded", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "guilded", identityId: id }, "failed to stop guilded adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "guilded", identityId: id }, "failed to stop existing guilded adapter"); }
            adapters.delete(key);
          }
          const base = createGuildedAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "guilded", identityId: id }, "guilded adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteGuildedIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const guilded = current.channels?.guilded;
          const accounts = Array.isArray((guilded as any)?.accounts) ? (((guilded as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, guilded: { ...(current.channels?.guilded ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.guildedAccounts.splice(0, config.guildedAccounts.length, ...config.guildedAccounts.filter((account) => account.id !== id));
          const key = adapterKey("guilded", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "guilded", identityId: id }, "failed to stop guilded adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listRevoltIdentities: async () => {
          return {
            items: config.revoltAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("revolt", account.id)),
            })),
          };
        },
        upsertRevoltIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const revolt = current.channels?.revolt;
          const accounts = Array.isArray((revolt as any)?.accounts) ? (((revolt as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, revolt: { ...(current.channels?.revolt ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.revoltAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.revoltAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.revoltAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.revoltAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("revolt", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "revolt", identityId: id }, "failed to stop revolt adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "revolt", identityId: id }, "failed to stop existing revolt adapter"); }
            adapters.delete(key);
          }
          const base = createRevoltAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "revolt", identityId: id }, "revolt adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteRevoltIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const revolt = current.channels?.revolt;
          const accounts = Array.isArray((revolt as any)?.accounts) ? (((revolt as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, revolt: { ...(current.channels?.revolt ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.revoltAccounts.splice(0, config.revoltAccounts.length, ...config.revoltAccounts.filter((account) => account.id !== id));
          const key = adapterKey("revolt", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "revolt", identityId: id }, "failed to stop revolt adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listKeybaseIdentities: async () => {
          return {
            items: config.keybaseAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("keybase", account.id)),
            })),
          };
        },
        upsertKeybaseIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const keybase = current.channels?.keybase;
          const accounts = Array.isArray((keybase as any)?.accounts) ? (((keybase as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, keybase: { ...(current.channels?.keybase ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.keybaseAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.keybaseAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.keybaseAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.keybaseAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("keybase", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "keybase", identityId: id }, "failed to stop keybase adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "keybase", identityId: id }, "failed to stop existing keybase adapter"); }
            adapters.delete(key);
          }
          const base = createKeybaseAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "keybase", identityId: id }, "keybase adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteKeybaseIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const keybase = current.channels?.keybase;
          const accounts = Array.isArray((keybase as any)?.accounts) ? (((keybase as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, keybase: { ...(current.channels?.keybase ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.keybaseAccounts.splice(0, config.keybaseAccounts.length, ...config.keybaseAccounts.filter((account) => account.id !== id));
          const key = adapterKey("keybase", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "keybase", identityId: id }, "failed to stop keybase adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listDiscourseIdentities: async () => {
          return {
            items: config.discourseAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("discourse", account.id)),
            })),
          };
        },
        upsertDiscourseIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const discourse = current.channels?.discourse;
          const accounts = Array.isArray((discourse as any)?.accounts) ? (((discourse as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, discourse: { ...(current.channels?.discourse ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.discourseAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.discourseAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.discourseAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.discourseAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("discourse", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "discourse", identityId: id }, "failed to stop discourse adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "discourse", identityId: id }, "failed to stop existing discourse adapter"); }
            adapters.delete(key);
          }
          const base = createDiscourseAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "discourse", identityId: id }, "discourse adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteDiscourseIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const discourse = current.channels?.discourse;
          const accounts = Array.isArray((discourse as any)?.accounts) ? (((discourse as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, discourse: { ...(current.channels?.discourse ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.discourseAccounts.splice(0, config.discourseAccounts.length, ...config.discourseAccounts.filter((account) => account.id !== id));
          const key = adapterKey("discourse", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "discourse", identityId: id }, "failed to stop discourse adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listGitterIdentities: async () => {
          return {
            items: config.gitterAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("gitter", account.id)),
            })),
          };
        },
        upsertGitterIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const gitter = current.channels?.gitter;
          const accounts = Array.isArray((gitter as any)?.accounts) ? (((gitter as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, gitter: { ...(current.channels?.gitter ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.gitterAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.gitterAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.gitterAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.gitterAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("gitter", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gitter", identityId: id }, "failed to stop gitter adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gitter", identityId: id }, "failed to stop existing gitter adapter"); }
            adapters.delete(key);
          }
          const base = createGitterAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "gitter", identityId: id }, "gitter adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteGitterIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const gitter = current.channels?.gitter;
          const accounts = Array.isArray((gitter as any)?.accounts) ? (((gitter as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, gitter: { ...(current.channels?.gitter ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.gitterAccounts.splice(0, config.gitterAccounts.length, ...config.gitterAccounts.filter((account) => account.id !== id));
          const key = adapterKey("gitter", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gitter", identityId: id }, "failed to stop gitter adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listThreemaIdentities: async () => {
          return {
            items: config.threemaAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("threema", account.id)),
            })),
          };
        },
        upsertThreemaIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const threema = current.channels?.threema;
          const accounts = Array.isArray((threema as any)?.accounts) ? (((threema as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, threema: { ...(current.channels?.threema ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.threemaAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.threemaAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.threemaAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.threemaAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("threema", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "threema", identityId: id }, "failed to stop threema adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "threema", identityId: id }, "failed to stop existing threema adapter"); }
            adapters.delete(key);
          }
          const base = createThreemaAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "threema", identityId: id }, "threema adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteThreemaIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const threema = current.channels?.threema;
          const accounts = Array.isArray((threema as any)?.accounts) ? (((threema as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, threema: { ...(current.channels?.threema ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.threemaAccounts.splice(0, config.threemaAccounts.length, ...config.threemaAccounts.filter((account) => account.id !== id));
          const key = adapterKey("threema", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "threema", identityId: id }, "failed to stop threema adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listNostrIdentities: async () => {
          return {
            items: config.nostrAccounts.map((account) => ({
              id: account.id,
              enabled: account.enabled !== false,
              running: adapters.has(adapterKey("nostr", account.id)),
            })),
          };
        },
        upsertNostrIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? "";
          if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id);
          if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false;
          const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath);
          const nostr = current.channels?.nostr;
          const accounts = Array.isArray((nostr as any)?.accounts) ? (((nostr as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let found = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId !== id) { nextAccounts.push(entry); continue; }
            found = true;
            const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : "";
            const directory = directoryInput || existingDirectory;
            nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) });
          }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, nostr: { ...(current.channels?.nostr ?? {}), enabled: true, accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          const idx = config.nostrAccounts.findIndex((account) => account.id === id);
          if (idx >= 0) {
            const prev = config.nostrAccounts[idx];
            const nextDirectory = directoryInput || (prev as any)?.directory || undefined;
            config.nostrAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) };
          } else {
            config.nostrAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          }
          const key = adapterKey("nostr", id);
          const existing = adapters.get(key);
          if (!enabled) {
            if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nostr", identityId: id }, "failed to stop nostr adapter"); } adapters.delete(key); }
            return { id, enabled: false, applied: true };
          }
          if (existing) {
            try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nostr", identityId: id }, "failed to stop existing nostr adapter"); }
            adapters.delete(key);
          }
          const base = createNostrAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound);
          const adapter = { ...base, key };
          adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, {
            timeoutMs: 2_500,
            onError: (error) => { logger.error({ error, channel: "nostr", identityId: id }, "nostr adapter start failed"); adapters.delete(key); },
          });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true };
          if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) };
          return { id, enabled: true, applied: true };
        },
        deleteNostrIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId);
          if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath);
          const nostr = current.channels?.nostr;
          const accounts = Array.isArray((nostr as any)?.accounts) ? (((nostr as any).accounts as unknown[]) ?? []) : [];
          const nextAccounts: any[] = [];
          let deleted = false;
          for (const entry of accounts) {
            if (!entry || typeof entry !== "object") continue;
            const record = entry as Record<string, unknown>;
            const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default");
            if (entryId === id) { deleted = true; continue; }
            nextAccounts.push(entry);
          }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, nostr: { ...(current.channels?.nostr ?? {}), accounts: nextAccounts } } };
          next.version = next.version ?? 1;
          writeConfigFile(config.configPath, next);
          config.configFile = next;
          config.nostrAccounts.splice(0, config.nostrAccounts.length, ...config.nostrAccounts.filter((account) => account.id !== id));
          const key = adapterKey("nostr", id);
          const existing = adapters.get(key);
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nostr", identityId: id }, "failed to stop nostr adapter"); } adapters.delete(key); }
          return { id, deleted };
        },

        listMumbleIdentities: async () => ({ items: config.mumbleAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("mumble", account.id)) })) }),
        upsertMumbleIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const mumble = current.channels?.mumble;
          const accounts = Array.isArray((mumble as any)?.accounts) ? (((mumble as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, mumble: { ...(current.channels?.mumble ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.mumbleAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.mumbleAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.mumbleAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.mumbleAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("mumble", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "mumble", identityId: id }, "failed to stop mumble adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "mumble", identityId: id }, "failed to stop existing mumble adapter"); } adapters.delete(key); }
          const base = createMumbleAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "mumble", identityId: id }, "mumble adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteMumbleIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const mumble = current.channels?.mumble; const accounts = Array.isArray((mumble as any)?.accounts) ? (((mumble as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, mumble: { ...(current.channels?.mumble ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.mumbleAccounts.splice(0, config.mumbleAccounts.length, ...config.mumbleAccounts.filter((account) => account.id !== id)); const key = adapterKey("mumble", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "mumble", identityId: id }, "failed to stop mumble adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listNextcloudTalkIdentities: async () => ({ items: config.nextcloudtalkAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("nextcloudtalk", account.id)) })) }),
        upsertNextcloudTalkIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const nextcloudtalk = current.channels?.nextcloudtalk;
          const accounts = Array.isArray((nextcloudtalk as any)?.accounts) ? (((nextcloudtalk as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, nextcloudtalk: { ...(current.channels?.nextcloudtalk ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.nextcloudtalkAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.nextcloudtalkAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.nextcloudtalkAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.nextcloudtalkAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("nextcloudtalk", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nextcloudtalk", identityId: id }, "failed to stop nextcloudtalk adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nextcloudtalk", identityId: id }, "failed to stop existing nextcloudtalk adapter"); } adapters.delete(key); }
          const base = createNextcloudTalkAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "nextcloudtalk", identityId: id }, "nextcloudtalk adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteNextcloudTalkIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const nextcloudtalk = current.channels?.nextcloudtalk; const accounts = Array.isArray((nextcloudtalk as any)?.accounts) ? (((nextcloudtalk as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, nextcloudtalk: { ...(current.channels?.nextcloudtalk ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.nextcloudtalkAccounts.splice(0, config.nextcloudtalkAccounts.length, ...config.nextcloudtalkAccounts.filter((account) => account.id !== id)); const key = adapterKey("nextcloudtalk", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "nextcloudtalk", identityId: id }, "failed to stop nextcloudtalk adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listRocketChatIdentities: async () => ({ items: config.rocketchatAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("rocketchat", account.id)) })) }),
        upsertRocketChatIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const rocketchat = current.channels?.rocketchat;
          const accounts = Array.isArray((rocketchat as any)?.accounts) ? (((rocketchat as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, rocketchat: { ...(current.channels?.rocketchat ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.rocketchatAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.rocketchatAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.rocketchatAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.rocketchatAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("rocketchat", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "rocketchat", identityId: id }, "failed to stop rocketchat adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "rocketchat", identityId: id }, "failed to stop existing rocketchat adapter"); } adapters.delete(key); }
          const base = createRocketChatAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "rocketchat", identityId: id }, "rocketchat adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteRocketChatIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const rocketchat = current.channels?.rocketchat; const accounts = Array.isArray((rocketchat as any)?.accounts) ? (((rocketchat as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, rocketchat: { ...(current.channels?.rocketchat ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.rocketchatAccounts.splice(0, config.rocketchatAccounts.length, ...config.rocketchatAccounts.filter((account) => account.id !== id)); const key = adapterKey("rocketchat", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "rocketchat", identityId: id }, "failed to stop rocketchat adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listNtfyIdentities: async () => ({ items: config.ntfyAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("ntfy", account.id)) })) }),
        upsertNtfyIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const ntfy = current.channels?.ntfy;
          const accounts = Array.isArray((ntfy as any)?.accounts) ? (((ntfy as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, ntfy: { ...(current.channels?.ntfy ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.ntfyAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.ntfyAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.ntfyAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.ntfyAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("ntfy", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "ntfy", identityId: id }, "failed to stop ntfy adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "ntfy", identityId: id }, "failed to stop existing ntfy adapter"); } adapters.delete(key); }
          const base = createNtfyAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "ntfy", identityId: id }, "ntfy adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteNtfyIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const ntfy = current.channels?.ntfy; const accounts = Array.isArray((ntfy as any)?.accounts) ? (((ntfy as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, ntfy: { ...(current.channels?.ntfy ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.ntfyAccounts.splice(0, config.ntfyAccounts.length, ...config.ntfyAccounts.filter((account) => account.id !== id)); const key = adapterKey("ntfy", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "ntfy", identityId: id }, "failed to stop ntfy adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listGotifyIdentities: async () => ({ items: config.gotifyAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("gotify", account.id)) })) }),
        upsertGotifyIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const gotify = current.channels?.gotify;
          const accounts = Array.isArray((gotify as any)?.accounts) ? (((gotify as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, gotify: { ...(current.channels?.gotify ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.gotifyAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.gotifyAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.gotifyAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.gotifyAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("gotify", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gotify", identityId: id }, "failed to stop gotify adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gotify", identityId: id }, "failed to stop existing gotify adapter"); } adapters.delete(key); }
          const base = createGotifyAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "gotify", identityId: id }, "gotify adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteGotifyIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const gotify = current.channels?.gotify; const accounts = Array.isArray((gotify as any)?.accounts) ? (((gotify as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, gotify: { ...(current.channels?.gotify ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.gotifyAccounts.splice(0, config.gotifyAccounts.length, ...config.gotifyAccounts.filter((account) => account.id !== id)); const key = adapterKey("gotify", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "gotify", identityId: id }, "failed to stop gotify adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listPumbleIdentities: async () => ({ items: config.pumbleAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("pumble", account.id)) })) }),
        upsertPumbleIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const pumble = current.channels?.pumble;
          const accounts = Array.isArray((pumble as any)?.accounts) ? (((pumble as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, pumble: { ...(current.channels?.pumble ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.pumbleAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.pumbleAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.pumbleAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.pumbleAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("pumble", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "pumble", identityId: id }, "failed to stop pumble adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "pumble", identityId: id }, "failed to stop existing pumble adapter"); } adapters.delete(key); }
          const base = createPumbleAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "pumble", identityId: id }, "pumble adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deletePumbleIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const pumble = current.channels?.pumble; const accounts = Array.isArray((pumble as any)?.accounts) ? (((pumble as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, pumble: { ...(current.channels?.pumble ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.pumbleAccounts.splice(0, config.pumbleAccounts.length, ...config.pumbleAccounts.filter((account) => account.id !== id)); const key = adapterKey("pumble", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "pumble", identityId: id }, "failed to stop pumble adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listFlockIdentities: async () => ({ items: config.flockAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("flock", account.id)) })) }),
        upsertFlockIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const flock = current.channels?.flock;
          const accounts = Array.isArray((flock as any)?.accounts) ? (((flock as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, flock: { ...(current.channels?.flock ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.flockAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.flockAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.flockAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.flockAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("flock", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "flock", identityId: id }, "failed to stop flock adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "flock", identityId: id }, "failed to stop existing flock adapter"); } adapters.delete(key); }
          const base = createFlockAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "flock", identityId: id }, "flock adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteFlockIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const flock = current.channels?.flock; const accounts = Array.isArray((flock as any)?.accounts) ? (((flock as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, flock: { ...(current.channels?.flock ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.flockAccounts.splice(0, config.flockAccounts.length, ...config.flockAccounts.filter((account) => account.id !== id)); const key = adapterKey("flock", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "flock", identityId: id }, "failed to stop flock adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listTwistIdentities: async () => ({ items: config.twistAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("twist", account.id)) })) }),
        upsertTwistIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const twist = current.channels?.twist;
          const accounts = Array.isArray((twist as any)?.accounts) ? (((twist as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, twist: { ...(current.channels?.twist ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.twistAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.twistAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.twistAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.twistAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("twist", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "twist", identityId: id }, "failed to stop twist adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "twist", identityId: id }, "failed to stop existing twist adapter"); } adapters.delete(key); }
          const base = createTwistAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "twist", identityId: id }, "twist adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteTwistIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const twist = current.channels?.twist; const accounts = Array.isArray((twist as any)?.accounts) ? (((twist as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, twist: { ...(current.channels?.twist ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.twistAccounts.splice(0, config.twistAccounts.length, ...config.twistAccounts.filter((account) => account.id !== id)); const key = adapterKey("twist", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "twist", identityId: id }, "failed to stop twist adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listDingTalkIdentities: async () => ({ items: config.dingtalkAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("dingtalk", account.id)) })) }),
        upsertDingTalkIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const dingtalk = current.channels?.dingtalk;
          const accounts = Array.isArray((dingtalk as any)?.accounts) ? (((dingtalk as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, dingtalk: { ...(current.channels?.dingtalk ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.dingtalkAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.dingtalkAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.dingtalkAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.dingtalkAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("dingtalk", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "dingtalk", identityId: id }, "failed to stop dingtalk adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "dingtalk", identityId: id }, "failed to stop existing dingtalk adapter"); } adapters.delete(key); }
          const base = createDingTalkAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "dingtalk", identityId: id }, "dingtalk adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteDingTalkIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const dingtalk = current.channels?.dingtalk; const accounts = Array.isArray((dingtalk as any)?.accounts) ? (((dingtalk as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, dingtalk: { ...(current.channels?.dingtalk ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.dingtalkAccounts.splice(0, config.dingtalkAccounts.length, ...config.dingtalkAccounts.filter((account) => account.id !== id)); const key = adapterKey("dingtalk", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "dingtalk", identityId: id }, "failed to stop dingtalk adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listZaloIdentities: async () => ({ items: config.zaloAccounts.map((account) => ({ id: account.id, enabled: account.enabled !== false, running: adapters.has(adapterKey("zalo", account.id)) })) }),
        upsertZaloIdentity: async (input: { id?: string; webhookUrl: string; enabled?: boolean; directory?: string }) => {
          const webhookUrl = input.webhookUrl?.trim() ?? ""; if (!webhookUrl) throw new Error("webhookUrl is required");
          const id = normalizeIdentityId(input.id); if (id === "env") throw new Error("identity id 'env' is reserved");
          const enabled = input.enabled !== false; const directoryInput = typeof input.directory === "string" ? input.directory.trim() : "";
          const { config: current } = readConfigFile(config.configPath); const zalo = current.channels?.zalo;
          const accounts = Array.isArray((zalo as any)?.accounts) ? (((zalo as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let found = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId !== id) { nextAccounts.push(entry); continue; } found = true; const existingDirectory = typeof record.directory === "string" ? record.directory.trim() : ""; const directory = directoryInput || existingDirectory; nextAccounts.push({ id, webhookUrl, enabled, ...(directory ? { directory } : {}) }); }
          if (!found) nextAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) });
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, zalo: { ...(current.channels?.zalo ?? {}), enabled: true, accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          const idx = config.zaloAccounts.findIndex((account) => account.id === id); if (idx >= 0) { const prev = config.zaloAccounts[idx]; const nextDirectory = directoryInput || (prev as any)?.directory || undefined; config.zaloAccounts[idx] = { id, webhookUrl, enabled, ...(nextDirectory ? { directory: String(nextDirectory).trim() } : {}) }; } else { config.zaloAccounts.push({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }); }
          const key = adapterKey("zalo", id); const existing = adapters.get(key);
          if (!enabled) { if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "zalo", identityId: id }, "failed to stop zalo adapter"); } adapters.delete(key); } return { id, enabled: false, applied: true }; }
          if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "zalo", identityId: id }, "failed to stop existing zalo adapter"); } adapters.delete(key); }
          const base = createZaloAdapter({ id, webhookUrl, enabled, ...(directoryInput ? { directory: directoryInput } : {}) }, config, logger, handleInbound); const adapter = { ...base, key }; adapters.set(key, adapter);
          const startResult = await startAdapterBounded(adapter, { timeoutMs: 2_500, onError: (error) => { logger.error({ error, channel: "zalo", identityId: id }, "zalo adapter start failed"); adapters.delete(key); } });
          if (startResult.status === "timeout") return { id, enabled: true, applied: false, starting: true }; if (startResult.status === "error") return { id, enabled: true, applied: false, error: String(startResult.error) }; return { id, enabled: true, applied: true };
        },
        deleteZaloIdentity: async (rawId: string) => {
          const id = normalizeIdentityId(rawId); if (id === "env") throw new Error("env identity cannot be deleted");
          const { config: current } = readConfigFile(config.configPath); const zalo = current.channels?.zalo; const accounts = Array.isArray((zalo as any)?.accounts) ? (((zalo as any).accounts as unknown[]) ?? []) : []; const nextAccounts: any[] = []; let deleted = false;
          for (const entry of accounts) { if (!entry || typeof entry !== "object") continue; const record = entry as Record<string, unknown>; const entryId = normalizeIdentityId(typeof record.id === "string" ? record.id : "default"); if (entryId === id) { deleted = true; continue; } nextAccounts.push(entry); }
          const next: OpenCodeRouterConfigFile = { ...current, channels: { ...current.channels, zalo: { ...(current.channels?.zalo ?? {}), accounts: nextAccounts } } }; next.version = next.version ?? 1; writeConfigFile(config.configPath, next); config.configFile = next;
          config.zaloAccounts.splice(0, config.zaloAccounts.length, ...config.zaloAccounts.filter((account) => account.id !== id)); const key = adapterKey("zalo", id); const existing = adapters.get(key); if (existing) { try { await existing.stop(); } catch (error) { logger.warn({ error, channel: "zalo", identityId: id }, "failed to stop zalo adapter"); } adapters.delete(key); } return { id, deleted };
        },

        listBindings: async (filters?: { channel?: string; identityId?: string }) => {
          const channelRaw = filters?.channel?.trim().toLowerCase();
          const identityIdRaw = filters?.identityId?.trim();
          let channel: ChannelName | undefined;
          if (channelRaw) {
            if (
              channelRaw === "telegram" ||
              channelRaw === "whatsapp" ||
              channelRaw === "discord" ||
              channelRaw === "matrix" ||
              channelRaw === "email" ||
              channelRaw === "webhooks" ||
              channelRaw === "signal" ||
              channelRaw === "teams" ||
              channelRaw === "mattermost" ||
              channelRaw === "googlechat" ||
              channelRaw === "webex" ||
              channelRaw === "feishu" ||
              channelRaw === "zulip" ||
              channelRaw === "line" ||
              channelRaw === "viber" ||
              channelRaw === "facebook" ||
              channelRaw === "mastodon" ||
              channelRaw === "bluesky" ||
              channelRaw === "reddit" ||
              channelRaw === "linkedin" ||
              channelRaw === "twitch" ||
              channelRaw === "irc" ||
              channelRaw === "xmpp" ||
              channelRaw === "guilded" ||
              channelRaw === "revolt" ||
              channelRaw === "keybase" ||
              channelRaw === "discourse" ||
              channelRaw === "gitter" ||
              channelRaw === "threema" ||
              channelRaw === "nostr" ||
              channelRaw === "mumble" ||
              channelRaw === "nextcloudtalk" ||
              channelRaw === "rocketchat" ||
              channelRaw === "ntfy" ||
              channelRaw === "gotify" ||
              channelRaw === "pumble" ||
              channelRaw === "flock" ||
              channelRaw === "twist" ||
              channelRaw === "dingtalk" ||
              channelRaw === "zalo" ||
              channelRaw === "slack"
            ) {
              channel = channelRaw as ChannelName;
            } else {
              throw new Error("Invalid channel");
            }
          }
          const identityId = identityIdRaw ? normalizeIdentityId(identityIdRaw) : undefined;
          const bindings = store.listBindings({ ...(channel ? { channel } : {}), ...(identityId ? { identityId } : {}) });
          return {
            items: bindings.map((entry) => ({
              channel: entry.channel,
              identityId: entry.identity_id,
              peerId: entry.peer_id,
              directory: entry.directory,
              updatedAt: entry.updated_at,
            })),
          };
        },
        setBinding: async (input: { channel: string; identityId?: string; peerId: string; directory: string }) => {
          const channel = input.channel.trim().toLowerCase();
          if (
            channel !== "telegram" &&
            channel !== "whatsapp" &&
            channel !== "discord" &&
            channel !== "matrix" &&
            channel !== "email" &&
            channel !== "webhooks" &&
            channel !== "signal" &&
            channel !== "teams" &&
            channel !== "mattermost" &&
            channel !== "googlechat" &&
            channel !== "webex" &&
            channel !== "feishu" &&
            channel !== "zulip" &&
            channel !== "line" &&
            channel !== "viber" &&
            channel !== "facebook" &&
            channel !== "mastodon" &&
            channel !== "bluesky" &&
            channel !== "reddit" &&
            channel !== "linkedin" &&
            channel !== "twitch" &&
            channel !== "irc" &&
            channel !== "xmpp" &&
            channel !== "guilded" &&
            channel !== "revolt" &&
            channel !== "keybase" &&
            channel !== "discourse" &&
            channel !== "gitter" &&
            channel !== "threema" &&
            channel !== "nostr" &&
            channel !== "mumble" &&
            channel !== "nextcloudtalk" &&
            channel !== "rocketchat" &&
            channel !== "ntfy" &&
            channel !== "gotify" &&
            channel !== "pumble" &&
            channel !== "flock" &&
            channel !== "twist" &&
            channel !== "dingtalk" &&
            channel !== "zalo" &&
            channel !== "slack"
          ) {
            throw new Error("Invalid channel");
          }
          const identityId = normalizeIdentityId(input.identityId);
          const peerKey = input.peerId.trim();
          const directory = input.directory.trim();
          if (!peerKey || !directory) {
            throw new Error("peerId and directory are required");
          }
          if (channel === "telegram" && !isTelegramPeerId(peerKey)) {
            throw invalidTelegramPeerIdError();
          }
          const scoped = resolveScopedDirectory(directory);
          if (!scoped.ok) {
            const error = new Error(scoped.error) as Error & { status?: number };
            error.status = 400;
            throw error;
          }
          const normalizedDir = scoped.directory;
          store.upsertBinding(channel as ChannelName, identityId, peerKey, normalizedDir);
          store.deleteSession(channel as ChannelName, identityId, peerKey);
          ensureEventSubscription(normalizedDir);
        },
        clearBinding: async (input: { channel: string; identityId?: string; peerId: string }) => {
          const channel = input.channel.trim().toLowerCase();
          if (
            channel !== "telegram" &&
            channel !== "whatsapp" &&
            channel !== "discord" &&
            channel !== "matrix" &&
            channel !== "email" &&
            channel !== "webhooks" &&
            channel !== "signal" &&
            channel !== "teams" &&
            channel !== "mattermost" &&
            channel !== "googlechat" &&
            channel !== "webex" &&
            channel !== "feishu" &&
            channel !== "zulip" &&
            channel !== "line" &&
            channel !== "viber" &&
            channel !== "facebook" &&
            channel !== "mastodon" &&
            channel !== "bluesky" &&
            channel !== "reddit" &&
            channel !== "linkedin" &&
            channel !== "twitch" &&
            channel !== "irc" &&
            channel !== "xmpp" &&
            channel !== "guilded" &&
            channel !== "revolt" &&
            channel !== "keybase" &&
            channel !== "discourse" &&
            channel !== "gitter" &&
            channel !== "threema" &&
            channel !== "nostr" &&
            channel !== "mumble" &&
            channel !== "nextcloudtalk" &&
            channel !== "rocketchat" &&
            channel !== "ntfy" &&
            channel !== "gotify" &&
            channel !== "pumble" &&
            channel !== "flock" &&
            channel !== "twist" &&
            channel !== "dingtalk" &&
            channel !== "zalo" &&
            channel !== "slack"
          ) {
            throw new Error("Invalid channel");
          }
          const identityId = normalizeIdentityId(input.identityId);
          const peerKey = input.peerId.trim();
          if (!peerKey) {
            throw new Error("peerId is required");
          }
          store.deleteBinding(channel as ChannelName, identityId, peerKey);
          store.deleteSession(channel as ChannelName, identityId, peerKey);
        },

        sendMessage: async (input: {
          channel: string;
          identityId?: string;
          directory?: string;
          peerId?: string;
          text?: string;
          parts?: OutboundMessagePart[];
          autoBind?: boolean;
        }) => {
          const channelRaw = input.channel.trim().toLowerCase();
          if (
            channelRaw !== "telegram" &&
            channelRaw !== "whatsapp" &&
            channelRaw !== "discord" &&
            channelRaw !== "matrix" &&
            channelRaw !== "email" &&
            channelRaw !== "webhooks" &&
            channelRaw !== "signal" &&
            channelRaw !== "teams" &&
            channelRaw !== "mattermost" &&
            channelRaw !== "googlechat" &&
            channelRaw !== "webex" &&
            channelRaw !== "feishu" &&
            channelRaw !== "zulip" &&
            channelRaw !== "line" &&
            channelRaw !== "viber" &&
            channelRaw !== "facebook" &&
            channelRaw !== "mastodon" &&
            channelRaw !== "bluesky" &&
            channelRaw !== "reddit" &&
            channelRaw !== "linkedin" &&
            channelRaw !== "twitch" &&
            channelRaw !== "irc" &&
            channelRaw !== "xmpp" &&
            channelRaw !== "guilded" &&
            channelRaw !== "revolt" &&
            channelRaw !== "keybase" &&
            channelRaw !== "discourse" &&
            channelRaw !== "gitter" &&
            channelRaw !== "threema" &&
            channelRaw !== "nostr" &&
            channelRaw !== "mumble" &&
            channelRaw !== "nextcloudtalk" &&
            channelRaw !== "rocketchat" &&
            channelRaw !== "ntfy" &&
            channelRaw !== "gotify" &&
            channelRaw !== "pumble" &&
            channelRaw !== "flock" &&
            channelRaw !== "twist" &&
            channelRaw !== "dingtalk" &&
            channelRaw !== "zalo" &&
            channelRaw !== "slack"
          ) {
            throw new Error("Invalid channel");
          }
          const channel = channelRaw as ChannelName;
          const identityId = input.identityId?.trim() ? normalizeIdentityId(input.identityId) : undefined;
          const directoryInput = (input.directory ?? "").trim();
          const peerId = (input.peerId ?? "").trim();
          const autoBind = input.autoBind === true;

          if (!directoryInput && !peerId) {
            throw new Error("directory or peerId is required");
          }
          if (channel === "telegram" && peerId && !isTelegramPeerId(peerId)) {
            throw invalidTelegramPeerIdError();
          }

          const normalizedDir = directoryInput ? (() => {
            const scoped = resolveScopedDirectory(directoryInput);
            if (!scoped.ok) {
              const error = new Error(scoped.error) as Error & { status?: number };
              error.status = 400;
              throw error;
            }
            return scoped.directory;
          })() : "";

          const baseDirectory = normalizedDir || workspaceRoot;
          const outboundParts = await resolveOutboundParts(baseDirectory, {
            text: input.text,
            parts: input.parts,
          });

          const makeTargetError = (
            targetIdentityId: string,
            targetPeerId: string,
            errorMessage: string,
            errorCode = "not_found",
          ): SendTargetDelivery => ({
            identityId: targetIdentityId,
            peerId: targetPeerId,
            attemptedParts: outboundParts.length,
            sentParts: 0,
            partResults: outboundParts.map((part, index) => ({
              index,
              type: part.type,
              sent: false,
              error: errorMessage,
              code: errorCode,
              retryable: false,
            })),
          });

          const deliveryFailed = (delivery: MessageDeliveryResult) =>
            delivery.attemptedParts > 0 && delivery.sentParts < delivery.attemptedParts;

          const primaryFailureMessage = (delivery: MessageDeliveryResult) =>
            delivery.partResults.find((part) => !part.sent)?.error || "Delivery failed";

          const resolveSendIdentityId = () => {
            if (identityId) return identityId;
            if (normalizedDir) {
              const configured = listIdentityConfigs(channel).find((entry) => {
                if (!entry.directory) return false;
                if (!adapters.has(adapterKey(channel, entry.id))) return false;
                return normalizeDirectory(entry.directory) === normalizedDir;
              });
              if (configured?.id) return configured.id;
            }
            const active = Array.from(adapters.values()).find((adapter) => adapter.name === channel);
            return active?.identityId;
          };

          const targetIdentityId = resolveSendIdentityId();
          if (peerId && !targetIdentityId) {
            return {
              channel,
              directory: normalizedDir || workspaceRootNormalized,
              peerId,
              attempted: 0,
              sent: 0,
              reason: `No ${channel} adapter is running for direct send`,
              targets: [],
            };
          }

          if (peerId && targetIdentityId) {
            const adapter = adapters.get(adapterKey(channel, targetIdentityId));
            if (!adapter) {
              const target = makeTargetError(targetIdentityId, peerId, "Adapter not running");
              return {
                channel,
                directory: normalizedDir || workspaceRootNormalized,
                identityId: targetIdentityId,
                peerId,
                attempted: 1,
                sent: 0,
                failures: [{ identityId: targetIdentityId, peerId, error: "Adapter not running" }],
                targets: [target],
              };
            }

            if (autoBind && normalizedDir) {
              store.upsertBinding(channel, targetIdentityId, peerId, normalizedDir);
              store.deleteSession(channel, targetIdentityId, peerId);
              ensureEventSubscription(normalizedDir);
            }

            const delivery = await deliverParts(channel, targetIdentityId, peerId, outboundParts, {
              kind: "system",
              display: false,
            });
            const failed = deliveryFailed(delivery);
            return {
              channel,
              directory: normalizedDir || workspaceRootNormalized,
              identityId: targetIdentityId,
              peerId,
              attempted: 1,
              sent: failed ? 0 : 1,
              ...(failed
                ? {
                    failures: [
                      {
                        identityId: targetIdentityId,
                        peerId,
                        error: primaryFailureMessage(delivery),
                      },
                    ],
                  }
                : {}),
              targets: [
                {
                  identityId: targetIdentityId,
                  peerId,
                  attemptedParts: delivery.attemptedParts,
                  sentParts: delivery.sentParts,
                  partResults: delivery.partResults,
                },
              ],
            };
          }

          const bindings = store.listBindings({
            channel,
            ...(identityId ? { identityId } : {}),
            directory: normalizedDir,
          });
          if (bindings.length === 0) {
            return {
              channel,
              directory: normalizedDir,
              ...(identityId ? { identityId } : {}),
              attempted: 0,
              sent: 0,
              reason: `No bound conversations for ${channel}${identityId ? `/${identityId}` : ""} at directory ${normalizedDir}`,
              targets: [],
            };
          }

          const failures: Array<{ identityId: string; peerId: string; error: string }> = [];
          const targets: SendTargetDelivery[] = [];
          let attempted = 0;
          let sent = 0;
          for (const binding of bindings) {
            attempted += 1;
            if (channel === "telegram" && !isTelegramPeerId(binding.peer_id)) {
              store.deleteBinding(channel, binding.identity_id, binding.peer_id);
              store.deleteSession(channel, binding.identity_id, binding.peer_id);
              const target = makeTargetError(
                binding.identity_id,
                binding.peer_id,
                "Invalid Telegram peerId binding removed (expected numeric chat_id)",
                "invalid_target",
              );
              targets.push(target);
              failures.push({
                identityId: binding.identity_id,
                peerId: binding.peer_id,
                error: "Invalid Telegram peerId binding removed (expected numeric chat_id)",
              });
              continue;
            }
            const adapter = adapters.get(adapterKey(channel, binding.identity_id));
            if (!adapter) {
              const target = makeTargetError(binding.identity_id, binding.peer_id, "Adapter not running");
              targets.push(target);
              failures.push({
                identityId: binding.identity_id,
                peerId: binding.peer_id,
                error: "Adapter not running",
              });
              continue;
            }
            const delivery = await deliverParts(channel, binding.identity_id, binding.peer_id, outboundParts, {
              kind: "system",
              display: false,
            });
            targets.push({
              identityId: binding.identity_id,
              peerId: binding.peer_id,
              attemptedParts: delivery.attemptedParts,
              sentParts: delivery.sentParts,
              partResults: delivery.partResults,
            });
            if (deliveryFailed(delivery)) {
              failures.push({
                identityId: binding.identity_id,
                peerId: binding.peer_id,
                error: primaryFailureMessage(delivery),
              });
            } else {
              sent += 1;
            }
          }

          return {
            channel,
            directory: normalizedDir,
            ...(identityId ? { identityId } : {}),
            attempted,
            sent,
            ...(failures.length ? { failures } : {}),
            targets,
          };
        },
      },
    );
  }

  const eventSubscriptions = new Map<string, AbortController>();

  const ensureEventSubscription = (directory: string) => {
    if (deps.disableEventStream) return;
    const resolved = directory.trim() || defaultDirectory;
    if (!resolved) return;
    if (eventSubscriptions.has(resolved)) return;

    const abort = new AbortController();
    eventSubscriptions.set(resolved, abort);
    const client = getClient(resolved);

    void (async () => {
      const subscription = await client.event.subscribe(undefined, { signal: abort.signal });
      for await (const raw of subscription.stream as AsyncIterable<unknown>) {
        const event = normalizeEvent(raw as any);
        if (!event) continue;

        if (event.type === "message.updated") {
          if (event.properties && typeof event.properties === "object") {
            const record = event.properties as Record<string, unknown>;
            const info = record.info as Record<string, unknown> | undefined;
            const sessionID = typeof info?.sessionID === "string" ? (info.sessionID as string) : null;
            const model = extractModelRef(info);
            if (sessionID && model) {
              const key = keyForSession(resolved, sessionID);
              sessionModels.set(key, model);
              const run = activeRuns.get(key);
              if (run) reportThinking(run);
            }
          }
        }

        if (event.type === "session.status") {
          if (event.properties && typeof event.properties === "object") {
            const record = event.properties as Record<string, unknown>;
            const sessionID = typeof record.sessionID === "string" ? record.sessionID : null;
            const status = record.status as { type?: unknown } | undefined;
            if (sessionID && (status?.type === "busy" || status?.type === "retry")) {
              const run = activeRuns.get(keyForSession(resolved, sessionID));
              if (run) {
                reportThinking(run);
                startTyping(run);
              }
            }
          }
        }

        if (event.type === "session.idle") {
          if (event.properties && typeof event.properties === "object") {
            const record = event.properties as Record<string, unknown>;
            const sessionID = typeof record.sessionID === "string" ? record.sessionID : null;
            if (sessionID) {
              const key = keyForSession(resolved, sessionID);
              stopTyping(key);
              const run = activeRuns.get(key);
              if (run) reportDone(run);
            }
          }
        }

        if (event.type === "message.part.updated") {
          const part = (event.properties as { part?: any })?.part;
          if (!part?.sessionID) continue;
          const run = activeRuns.get(keyForSession(resolved, part.sessionID));
          if (!run || !run.toolUpdatesEnabled) continue;
          if (part.type !== "tool") continue;

          const callId = part.callID as string | undefined;
          if (!callId) continue;
          const state = part.state as { status?: string; input?: Record<string, unknown>; output?: string; title?: string };
          const status = state?.status ?? "unknown";
          if (run.seenToolStates.get(callId) === status) continue;
          run.seenToolStates.set(callId, status);

          const label = TOOL_LABELS[part.tool] ?? part.tool;
          const title = state.title || truncateText(formatInputSummary(state.input ?? {}), 120) || "running";
          let message = `[tool] ${label} ${status}: ${title}`;

          if (status === "completed" && state.output) {
            const output = truncateText(state.output.trim(), config.toolOutputLimit);
            if (output) message += `\n${output}`;
          }

          await sendText(run.channel, run.identityId, run.peerId, message, { kind: "tool" });
        }

        if (event.type === "permission.asked") {
          const permission = event.properties as { id?: string; sessionID?: string };
          if (!permission?.id || !permission.sessionID) continue;
          const response = config.permissionMode === "deny" ? "reject" : "always";
          await client.permission.respond({
            sessionID: permission.sessionID,
            permissionID: permission.id,
            response,
          });
          if (response === "reject") {
            const run = activeRuns.get(keyForSession(resolved, permission.sessionID));
            if (run) {
              await sendText(run.channel, run.identityId, run.peerId, "Permission denied. Update configuration to allow tools.", {
                kind: "system",
              });
            }
          }
        }
      }
    })().catch((error) => {
      if (abort.signal.aborted) return;
      logger.error({ error, directory: resolved }, "event stream closed");
    });
  };

  ensureEventSubscription(defaultDirectory);

  async function sendText(
    channel: ChannelName,
    identityId: string,
    peerId: string,
    text: string,
    options: { kind?: OutboundKind; display?: boolean } = {},
  ) {
    const parts: OutboundMessagePart[] =
      text.startsWith("FILE:") && text.substring(5).trim()
        ? [{ type: "file", filePath: text.substring(5).trim() }]
        : [{ type: "text", text }];
    const delivery = await deliverParts(channel, identityId, peerId, parts, options);
    if (delivery.sentParts < delivery.attemptedParts) {
      const message = delivery.partResults.find((part) => !part.sent)?.error || "Failed to send message";
      throw new Error(message);
    }
  }

  async function handleTelegramPairingGate(input: {
    identityId: string;
    peerKey: string;
    peerId: string;
    text: string;
    bindingDirectory?: string;
    sessionDirectory?: string;
  }): Promise<"continue" | "handled"> {
    const access = resolveTelegramIdentityAccess(input.identityId);
    if (access.access !== "private") {
      return "continue";
    }

    const hasKnownBinding = Boolean(input.bindingDirectory?.trim() || input.sessionDirectory?.trim());
    if (hasKnownBinding) {
      return "continue";
    }

    const pairingCode = extractPairingCodeFromCommand(input.text);
    if (!pairingCode) {
      await sendText(
        "telegram",
        input.identityId,
        input.peerId,
        "This Telegram bot is private. Ask your OpenWork host for the pairing code, then send /pair <code>.",
        { kind: "system" },
      );
      return "handled";
    }

    if (!access.pairingCodeHash) {
      await sendText(
        "telegram",
        input.identityId,
        input.peerId,
        "This Telegram bot is private but missing a pairing code. Ask your OpenWork host to reconnect it.",
        { kind: "system" },
      );
      return "handled";
    }

    if (hashPairingCode(pairingCode) !== access.pairingCodeHash) {
      await sendText("telegram", input.identityId, input.peerId, "Invalid pairing code. Try again with /pair <code>.", {
        kind: "system",
      });
      return "handled";
    }

    const identityDirectory = resolveIdentityDirectory("telegram", input.identityId);
    const boundDirectoryCandidate = identityDirectory || defaultDirectory;
    const hasExplicitBinding = Boolean(identityDirectory);
    if (!boundDirectoryCandidate || (!hasExplicitBinding && isDangerousRootDirectory(boundDirectoryCandidate))) {
      await sendText(
        "telegram",
        input.identityId,
        input.peerId,
        "No workspace directory configured for this identity. Ask your OpenWork host to set it, or reply with /dir <path>.",
        { kind: "system" },
      );
      return "handled";
    }

    const scopedBound = resolveScopedDirectory(boundDirectoryCandidate);
    if (!scopedBound.ok) {
      await sendText("telegram", input.identityId, input.peerId, scopedBound.error, { kind: "system" });
      return "handled";
    }

    const boundDirectory = scopedBound.directory;
    store.upsertBinding("telegram", input.identityId, input.peerKey, boundDirectory);
    store.deleteSession("telegram", input.identityId, input.peerKey);
    ensureEventSubscription(boundDirectory);
    logger.info(
      { channel: "telegram", identityId: input.identityId, peerId: input.peerKey, directory: boundDirectory },
      "telegram private identity paired",
    );
    await sendText(
      "telegram",
      input.identityId,
      input.peerId,
      "Pairing successful. This chat is now linked to your worker.",
      { kind: "system" },
    );
    return "handled";
  }

  async function handleInbound(message: InboundMessage) {
    const adapter = adapters.get(adapterKey(message.channel, message.identityId));
    if (!adapter) return;
    recordInboundActivity(Date.now());
    const normalizedParts: InboundMessagePart[] =
      Array.isArray(message.parts) && message.parts.length
        ? message.parts
        : message.text.trim()
          ? [{ type: "text", text: message.text }]
          : [];
    const inboundText = textFromInboundParts(normalizedParts, message.text).trim();
    let inbound: InboundMessage = {
      ...message,
      text: inboundText,
      ...(normalizedParts.length ? { parts: normalizedParts } : {}),
    };

    if (inbound.fromMe) {
      logger.debug(
        {
          channel: inbound.channel,
          identityId: inbound.identityId,
          peerId: inbound.peerId,
        },
        "inbound ignored (self-authored)",
      );
      return;
    }

    const reporterInboundText =
      inbound.text || summarizeInboundPartsForReporter(inbound.parts) || "[empty message]";
    logger.debug(
      {
        channel: inbound.channel,
        identityId: inbound.identityId,
        peerId: inbound.peerId,
        fromMe: inbound.fromMe,
        length: reporterInboundText.length,
        preview: truncateText(reporterInboundText.trim(), 120),
      },
      "inbound received",
    );
    logger.info(
      { channel: inbound.channel, identityId: inbound.identityId, peerId: inbound.peerId, length: reporterInboundText.length },
      "received message",
    );
    const peerKey = inbound.peerId;
    const trimmedText = inbound.text.trim();
    let binding = store.getBinding(inbound.channel, inbound.identityId, peerKey);
    let session = store.getSession(inbound.channel, inbound.identityId, peerKey);

    if (inbound.channel === "telegram") {
      const pairingGate = await handleTelegramPairingGate({
        identityId: inbound.identityId,
        peerKey,
        peerId: inbound.peerId,
        text: trimmedText,
        ...(binding?.directory?.trim() ? { bindingDirectory: binding.directory } : {}),
        ...(session?.directory?.trim() ? { sessionDirectory: session.directory ?? undefined } : {}),
      });
      if (pairingGate === "handled") return;
      binding = store.getBinding(inbound.channel, inbound.identityId, peerKey);
      session = store.getSession(inbound.channel, inbound.identityId, peerKey);
    }

    // Handle bot commands
    if (trimmedText.startsWith("/")) {
      const commandHandled = await handleCommand(
        inbound.channel,
        inbound.identityId,
        peerKey,
        inbound.peerId,
        trimmedText,
      );
      if (commandHandled) return;
    }

    reporter?.onInbound?.({
      channel: inbound.channel,
      identityId: inbound.identityId,
      peerId: inbound.peerId,
      text: reporterInboundText,
      fromMe: inbound.fromMe,
    });

    const identityDirectory = resolveIdentityDirectory(inbound.channel, inbound.identityId);

    const boundDirectoryCandidate =
      binding?.directory?.trim() || session?.directory?.trim() || identityDirectory || defaultDirectory;

    const hasExplicitBinding = Boolean(binding?.directory?.trim() || session?.directory?.trim() || identityDirectory);
    if (!boundDirectoryCandidate || (!hasExplicitBinding && isDangerousRootDirectory(boundDirectoryCandidate))) {
      await sendText(
        inbound.channel,
        inbound.identityId,
        inbound.peerId,
        "No workspace directory configured for this identity. Ask your OpenWork host to set it, or reply with /dir <path>.",
        { kind: "system" },
      );
      return;
    }

    const scopedBound = resolveScopedDirectory(boundDirectoryCandidate);
    if (!scopedBound.ok) {
      await sendText(inbound.channel, inbound.identityId, inbound.peerId, scopedBound.error, { kind: "system" });
      return;
    }
    const boundDirectory = scopedBound.directory;

    const shouldAutoBind = !(
      inbound.channel === "telegram" && resolveTelegramIdentityAccess(inbound.identityId).access === "private"
    );
    if (shouldAutoBind && !binding?.directory?.trim()) {
      store.upsertBinding(inbound.channel, inbound.identityId, peerKey, boundDirectory);
    }

    ensureEventSubscription(boundDirectory);

    const sessionID =
      session?.session_id && normalizeDirectory(session?.directory ?? "") === normalizeDirectory(boundDirectory)
        ? session.session_id
        : await createSession({
            channel: inbound.channel,
            identityId: inbound.identityId,
            peerId: inbound.peerId,
            peerKey,
            directory: boundDirectory,
          });
    const key = keyForSession(boundDirectory, sessionID);
    logger.debug(
      {
        sessionID,
        channel: inbound.channel,
        peerId: inbound.peerId,
        reused: Boolean(session?.session_id),
      },
      "session resolved",
    );

    enqueue(key, async () => {
      const runState: RunState = {
        key,
        directory: boundDirectory,
        sessionID,
        channel: inbound.channel,
        identityId: inbound.identityId,
        adapterKey: adapterKey(inbound.channel, inbound.identityId),
        peerId: inbound.peerId,
        peerKey,
        toolUpdatesEnabled: config.toolUpdatesEnabled,
        seenToolStates: new Map(),
      };
      activeRuns.set(key, runState);
      reportThinking(runState);
      startTyping(runState);
      try {
        const effectiveModel = getUserModel(inbound.channel, inbound.identityId, peerKey, config.model);
        const messagingAgent = await loadMessagingAgentConfig();
        const effectiveInstructions = [messagingAgent.instructions, DEFAULT_MESSAGING_AGENT_INSTRUCTIONS]
          .map((value) => value.trim())
          .filter(Boolean)
          .join("\n\n");
        const attachmentSummary = summarizeInboundPartsForPrompt(inbound.parts);
        const incomingText = inbound.text || "(no text; user sent media)";
        const promptText = [
          "You are handling a Slack/Telegram message via OpenWork.",
          `Workspace agent file: ${messagingAgent.filePath}`,
          ...(messagingAgent.selectedAgent ? [`Selected OpenCode agent: ${messagingAgent.selectedAgent}`] : []),
          "Follow these workspace messaging instructions:",
          effectiveInstructions,
          "",
          "Incoming user message:",
          incomingText,
          ...(attachmentSummary.length ? ["", "Incoming attachments:", ...attachmentSummary] : []),
        ].join("\n");
        logger.debug(
          {
            sessionID,
            length: inbound.text.length,
            model: effectiveModel,
            agent: messagingAgent.selectedAgent,
          },
          "prompt start",
        );

        type PromptPart = { type?: string; text?: string; ignored?: boolean };

        const extractReply = (parts: PromptPart[]) =>
          parts
            .filter((part) => part.type === "text" && !part.ignored)
            .map((part) => part.text ?? "")
            .join("\n")
            .trim();

        const logPromptResponse = (attempt: "initial" | "retry", parts: PromptPart[]) => {
          const textParts = parts.filter((part) => part.type === "text" && !part.ignored);
          logger.debug(
            {
              sessionID,
              attempt,
              partCount: parts.length,
              textCount: textParts.length,
              partTypes: parts.map((p) => p.type),
              ignoredCount: parts.filter((p) => p.ignored).length,
            },
            "prompt response",
          );
        };

        const runPrompt = async (): Promise<PromptPart[]> => {
          const response = await getClient(boundDirectory).session.prompt({
            sessionID,
            parts: [{ type: "text", text: promptText }],
            ...(effectiveModel ? { model: effectiveModel } : {}),
            ...(messagingAgent.selectedAgent ? { agent: messagingAgent.selectedAgent } : {}),
          });
          return (response as { parts?: PromptPart[] }).parts ?? [];
        };

        let parts = await runPrompt();
        logPromptResponse("initial", parts);
        let reply = extractReply(parts);

        if (!reply && !parts.some((part) => part.type === "tool")) {
          logger.warn({ sessionID }, "prompt returned no visible text; retrying once");
          parts = await runPrompt();
          logPromptResponse("retry", parts);
          reply = extractReply(parts);
        }

        if (reply) {
          logger.debug({ sessionID, replyLength: reply.length }, "reply built");
          await sendText(inbound.channel, inbound.identityId, inbound.peerId, reply, { kind: "reply" });
        } else {
          logger.warn(
            { sessionID, partTypes: parts.map((part) => part.type), ignoredCount: parts.filter((part) => part.ignored).length },
            "prompt returned no visible text; clearing session",
          );
          store.deleteSession(inbound.channel, inbound.identityId, peerKey);
          await sendText(
            inbound.channel,
            inbound.identityId,
            inbound.peerId,
            "No visible response was generated. I reset this chat session in case stale state was blocking replies. Send your message again.",
            {
              kind: "system",
            },
          );
        }
      } catch (error) {
        // Log full error details for debugging
        const errorDetails = {
          message: error instanceof Error ? error.message : String(error),
          name: error instanceof Error ? error.name : undefined,
          stack: error instanceof Error ? error.stack?.split("\n").slice(0, 3).join("\n") : undefined,
          cause: error instanceof Error ? (error as any).cause : undefined,
          status: (error as any)?.status ?? (error as any)?.statusCode ?? undefined,
        };
        logger.error({ error: errorDetails, sessionID }, "prompt failed");
        
        // Extract meaningful error details
        let errorMessage = "Error: failed to reach OpenCode.";
        if (error instanceof Error) {
          const msg = error.message || "";
          // Check for common error patterns
          if (msg.includes("401") || msg.includes("Unauthorized")) {
            errorMessage = "Error: OpenCode authentication failed (401). Check credentials.";
          } else if (msg.includes("403") || msg.includes("Forbidden")) {
            errorMessage = "Error: OpenCode access forbidden (403).";
          } else if (msg.includes("404") || msg.includes("Not Found")) {
            errorMessage = "Error: OpenCode endpoint not found (404).";
          } else if (msg.includes("429") || msg.includes("rate limit")) {
            errorMessage = "Error: Rate limited. Please wait and try again.";
          } else if (msg.includes("500") || msg.includes("Internal Server")) {
            errorMessage = "Error: OpenCode server error (500).";
          } else if (msg.includes("model") || msg.includes("provider")) {
            errorMessage = `Error: Model/provider issue - ${msg.slice(0, 100)}`;
          } else if (msg.includes("ECONNREFUSED") || msg.includes("connection")) {
            errorMessage = "Error: Cannot connect to OpenCode. Is it running?";
          } else if (msg.trim()) {
            // Include the actual error message (truncated)
            errorMessage = `Error: ${msg.slice(0, 150)}`;
          }
        }
        
        await sendText(inbound.channel, inbound.identityId, inbound.peerId, errorMessage, {
          kind: "system",
        });
      } finally {
        stopTyping(key);
        reportDone(runState);
        activeRuns.delete(key);
      }
    });
  }

  async function handleCommand(
    channel: ChannelName,
    identityId: string,
    peerKey: string,
    peerId: string,
    text: string,
  ): Promise<boolean> {
    const parts = text.slice(1).split(/\s+/);
    const command = parts[0]?.toLowerCase();
    const args = parts.slice(1);

    // Model switching commands
    if (command && MODEL_PRESETS[command]) {
      const model = MODEL_PRESETS[command];
      setUserModel(channel, identityId, peerKey, model);
      await sendText(channel, identityId, peerId, `Model switched to ${model.providerID}/${model.modelID}`, {
        kind: "system",
      });
      logger.info({ channel, peerId: peerKey, model }, "model switched via command");
      return true;
    }

    // /model command - show current model
    if (command === "model") {
      const current = getUserModel(channel, identityId, peerKey, config.model);
      const modelStr = current ? `${current.providerID}/${current.modelID}` : "default";
      await sendText(channel, identityId, peerId, `Current model: ${modelStr}`, { kind: "system" });
      return true;
    }

    // /reset command - clear model override and session
    if (command === "reset") {
      setUserModel(channel, identityId, peerKey, undefined);
      store.deleteSession(channel, identityId, peerKey);
      await sendText(channel, identityId, peerId, "Session and model reset. Send a message to start fresh.", {
        kind: "system",
      });
      logger.info({ channel, peerId: peerKey }, "session and model reset");
      return true;
    }

    if (command === "pair") {
      if (channel !== "telegram") {
        await sendText(channel, identityId, peerId, "Pairing is only available for Telegram private bots.", {
          kind: "system",
        });
        return true;
      }
      const binding = store.getBinding(channel, identityId, peerKey);
      const session = store.getSession(channel, identityId, peerKey);
      const pairingGate = await handleTelegramPairingGate({
        identityId,
        peerKey,
        peerId,
        text,
        ...(binding?.directory?.trim() ? { bindingDirectory: binding.directory } : {}),
        ...(session?.directory?.trim() ? { sessionDirectory: session.directory ?? undefined } : {}),
      });
      if (pairingGate === "handled") return true;
      await sendText(channel, identityId, peerId, "This chat is already paired.", { kind: "system" });
      return true;
    }

    if (command === "dir" || command === "cd") {
      const next = args.join(" ").trim();
      if (!next) {
        const binding = store.getBinding(channel, identityId, peerKey);
        const current =
          binding?.directory?.trim() || store.getSession(channel, identityId, peerKey)?.directory?.trim() || defaultDirectory;
        await sendText(channel, identityId, peerId, `Current directory: ${current || "(none)"}`, { kind: "system" });
        return true;
      }
      const scoped = resolveScopedDirectory(next);
      if (!scoped.ok) {
        await sendText(channel, identityId, peerId, scoped.error, { kind: "system" });
        return true;
      }
      const normalized = scoped.directory;
      store.upsertBinding(channel, identityId, peerKey, normalized);
      store.deleteSession(channel, identityId, peerKey);
      ensureEventSubscription(normalized);
      await sendText(channel, identityId, peerId, `Directory set to: ${normalized}`, { kind: "system" });
      return true;
    }

    if (command === "agent") {
      const config = await loadMessagingAgentConfig();
      await sendText(
        channel,
        identityId,
        peerId,
        [
          `Scope: workspace`,
          `Agent file: ${config.filePath}`,
          `OpenCode agent: ${config.selectedAgent ?? "(none)"}`,
          `Status: ${config.loaded ? "loaded" : "missing or empty"}`,
        ].join("\n"),
        { kind: "system" },
      );
      return true;
    }

    // /help command
    if (command === "help") {
      const helpText = `/opus - Claude Opus 4.5\n/codex - GPT 5.2 Codex\n/pair <code> - pair this chat with a private Telegram bot\n/dir <path> - bind this chat to a workspace directory\n/dir - show current directory\n/agent - show workspace agent scope/path\n/model - show current\n/reset - start fresh\n/help - this`;
      await sendText(channel, identityId, peerId, helpText, { kind: "system" });
      return true;
    }

    // Unknown command - don't handle, let it pass through as a message
    return false;
  }

  async function createSession(input: {
    channel: ChannelName;
    identityId: string;
    peerId: string;
    peerKey: string;
    directory: string;
  }): Promise<string> {
    const title = `opencode-router ${input.channel}/${input.identityId} ${input.peerId}`;
    const session = await getClient(input.directory).session.create({
      title,
      permission: buildPermissionRules(config.permissionMode),
    });
    const sessionID = (session as { id?: string }).id;
    if (!sessionID) throw new Error("Failed to create session");
    store.upsertSession(input.channel, input.identityId, input.peerKey, sessionID, input.directory);
    logger.info(
      { sessionID, channel: input.channel, identityId: input.identityId, peerId: input.peerKey, directory: input.directory },
      "session created",
    );
    reportStatus?.(
      `${CHANNEL_LABELS[input.channel]}/${input.identityId} session created for ${formatPeer(input.channel, input.peerId)} (ID: ${sessionID}).`,
    );
    await sendText(input.channel, input.identityId, input.peerId, "🧭 Session started.", { kind: "system" });
    return sessionID;
  }

  function enqueue(key: string, task: () => Promise<void>) {
    const previous = sessionQueue.get(key) ?? Promise.resolve();
    const next = previous
      .then(task)
      .catch((error) => {
        logger.error({ error }, "session task failed");
      })
      .finally(() => {
        if (sessionQueue.get(key) === next) {
          sessionQueue.delete(key);
        }
      });
    sessionQueue.set(key, next);
  }

  for (const adapter of Array.from(adapters.values())) {
    const startResult = await startAdapterBounded(adapter, {
      timeoutMs: 8_000,
      onError: (error) => {
        logger.error({ error, channel: adapter.name, identityId: adapter.identityId }, "adapter start failed");
        adapters.delete(adapter.key);
      },
    });

    if (startResult.status === "timeout") {
      logger.warn({ channel: adapter.name, identityId: adapter.identityId, timeoutMs: 8_000 }, "adapter start timed out");
      reportStatus?.(`${CHANNEL_LABELS[adapter.name]}/${adapter.identityId} adapter starting...`);
      continue;
    }

    if (startResult.status === "error") {
      reportStatus?.(`${CHANNEL_LABELS[adapter.name]}/${adapter.identityId} adapter failed to start.`);
      continue;
    }

    reportStatus?.(`${CHANNEL_LABELS[adapter.name]}/${adapter.identityId} adapter started.`);
  }

  logger.info({ channels: Array.from(adapters.keys()) }, "bridge started");
  reportStatus?.(`Bridge running. Logs: ${config.logFile}`);

  return {
    async stop() {
      if (healthTimer) {
        clearInterval(healthTimer);
        healthTimer = null;
      }
      if (stopHealthServer) stopHealthServer();
      for (const abort of eventSubscriptions.values()) {
        abort.abort();
      }
      eventSubscriptions.clear();
      for (const timer of typingLoops.values()) {
        clearInterval(timer);
      }
      typingLoops.clear();
      for (const adapter of adapters.values()) {
        await adapter.stop();
      }
      store.close();
      await delay(50);
    },
    async dispatchInbound(message: {
      channel: ChannelName;
      identityId?: string;
      peerId: string;
      text?: string;
      parts?: InboundMessagePart[];
      raw?: unknown;
      fromMe?: boolean;
    }) {
      const identityId = (message.identityId ?? "default").trim() || "default";
      await handleInbound({
        channel: message.channel,
        identityId,
        peerId: message.peerId,
        text: message.text ?? "",
        ...(Array.isArray(message.parts) ? { parts: message.parts } : {}),
        raw: message.raw ?? null,
        fromMe: message.fromMe,
      });

      // For tests and programmatic callers: wait for the session queue to drain.
      const peerKey = message.peerId;
      const session = store.getSession(message.channel, identityId, peerKey);
      const sessionID = session?.session_id;
      const directory =
        session?.directory?.trim() || store.getBinding(message.channel, identityId, peerKey)?.directory?.trim() || defaultDirectory;
      const pending = sessionID && directory ? sessionQueue.get(keyForSession(directory, sessionID)) : null;
      if (pending) {
        await pending;
      }
    },
  };
}
