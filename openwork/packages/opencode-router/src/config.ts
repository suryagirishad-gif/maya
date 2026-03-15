import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import dotenv from "dotenv";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const packageDir = path.resolve(moduleDir, "..");
dotenv.config({ path: path.join(packageDir, ".env") });
dotenv.config();

export type ChannelName = "telegram" | "whatsapp" | "discord" | "matrix" | "email" | "webhooks" | "signal" | "teams" | "mattermost" | "googlechat" | "webex" | "feishu" | "zulip" | "line" | "viber" | "facebook" | "mastodon" | "bluesky" | "reddit" | "linkedin" | "twitch" | "irc" | "xmpp" | "guilded" | "revolt" | "keybase" | "discourse" | "gitter" | "threema" | "nostr" | "mumble" | "nextcloudtalk" | "rocketchat" | "ntfy" | "gotify" | "pumble" | "flock" | "twist" | "dingtalk" | "zalo" | "slack";

export type TelegramIdentity = {
  id: string;
  token: string;
  enabled?: boolean;
  // Optional default workspace directory to route peers into.
  // When set, opencodeRouter will auto-bind new peerIds to this directory.
  directory?: string;
  // Optional access mode. Private mode requires `/pair <code>` before first use.
  access?: "public" | "private";
  // sha256 hash (hex) of normalized pairing code for private mode.
  pairingCodeHash?: string;
};

export type SlackIdentity = {
  id: string;
  botToken: string;
  appToken: string;
  enabled?: boolean;
  directory?: string;
};

export type WhatsAppIdentity = {
  id: string;
  enabled?: boolean;
  directory?: string;
  authDir?: string;
};

export type DiscordIdentity = {
  id: string;
  token: string;
  enabled?: boolean;
  directory?: string;
};

export type MatrixIdentity = {
  id: string;
  homeserverUrl: string;
  accessToken: string;
  userId?: string;
  enabled?: boolean;
  directory?: string;
};

export type EmailIdentity = {
  id: string;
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
};

export type WebhooksIdentity = {
  id: string;
  endpointUrl: string;
  authHeader?: string;
  enabled?: boolean;
  directory?: string;
};

export type SignalIdentity = {
  id: string;
  endpointUrl: string;
  number: string;
  authToken?: string;
  enabled?: boolean;
  directory?: string;
};

export type TeamsIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MattermostIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GoogleChatIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type WebexIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type FeishuIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ZulipIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type LineIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ViberIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type FacebookIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MastodonIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type BlueskyIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RedditIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type LinkedInIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type TwitchIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type IrcIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type XmppIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GuildedIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RevoltIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type KeybaseIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type DiscourseIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GitterIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ThreemaIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type NostrIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MumbleIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type NextcloudTalkIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RocketChatIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type NtfyIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GotifyIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type PumbleIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type FlockIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type TwistIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type DingTalkIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ZaloIdentity = {
  id: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type OpenCodeRouterConfigFile = {
  version: number;
  opencodeUrl?: string;
  opencodeDirectory?: string;
  groupsEnabled?: boolean;
  channels?: {
    telegram?: {
      enabled?: boolean;
      // New format (multi-bot)
      bots?: TelegramIdentity[];
      // Legacy (single)
      token?: string;
    };
    slack?: {
      enabled?: boolean;
      // New format (multi-app)
      apps?: SlackIdentity[];
      // Legacy (single)
      botToken?: string;
      appToken?: string;
    };
    whatsapp?: {
      enabled?: boolean;
      accounts?: WhatsAppIdentity[];
    };
    discord?: {
      enabled?: boolean;
      bots?: DiscordIdentity[];
    };
    matrix?: {
      enabled?: boolean;
      accounts?: MatrixIdentity[];
    };
    email?: {
      enabled?: boolean;
      accounts?: EmailIdentity[];
    };
    webhooks?: {
      enabled?: boolean;
      accounts?: WebhooksIdentity[];
    };
    signal?: {
      enabled?: boolean;
      accounts?: SignalIdentity[];
    };
    teams?: {
      enabled?: boolean;
      accounts?: TeamsIdentity[];
    };
    mattermost?: {
      enabled?: boolean;
      accounts?: MattermostIdentity[];
    };
    googlechat?: {
      enabled?: boolean;
      accounts?: GoogleChatIdentity[];
    };
    webex?: {
      enabled?: boolean;
      accounts?: WebexIdentity[];
    };
    feishu?: {
      enabled?: boolean;
      accounts?: FeishuIdentity[];
    };
    zulip?: {
      enabled?: boolean;
      accounts?: ZulipIdentity[];
    };
    line?: {
      enabled?: boolean;
      accounts?: LineIdentity[];
    };
    viber?: {
      enabled?: boolean;
      accounts?: ViberIdentity[];
    };
    facebook?: {
      enabled?: boolean;
      accounts?: FacebookIdentity[];
    };
    mastodon?: {
      enabled?: boolean;
      accounts?: MastodonIdentity[];
    };
    bluesky?: {
      enabled?: boolean;
      accounts?: BlueskyIdentity[];
    };
    reddit?: {
      enabled?: boolean;
      accounts?: RedditIdentity[];
    };
    linkedin?: {
      enabled?: boolean;
      accounts?: LinkedInIdentity[];
    };
    twitch?: {
      enabled?: boolean;
      accounts?: TwitchIdentity[];
    };
    irc?: {
      enabled?: boolean;
      accounts?: IrcIdentity[];
    };
    xmpp?: {
      enabled?: boolean;
      accounts?: XmppIdentity[];
    };
    guilded?: {
      enabled?: boolean;
      accounts?: GuildedIdentity[];
    };
    revolt?: {
      enabled?: boolean;
      accounts?: RevoltIdentity[];
    };
    keybase?: {
      enabled?: boolean;
      accounts?: KeybaseIdentity[];
    };
    discourse?: {
      enabled?: boolean;
      accounts?: DiscourseIdentity[];
    };
    gitter?: {
      enabled?: boolean;
      accounts?: GitterIdentity[];
    };
    threema?: {
      enabled?: boolean;
      accounts?: ThreemaIdentity[];
    };
    nostr?: {
      enabled?: boolean;
      accounts?: NostrIdentity[];
    };
    mumble?: {
      enabled?: boolean;
      accounts?: MumbleIdentity[];
    };
    nextcloudtalk?: {
      enabled?: boolean;
      accounts?: NextcloudTalkIdentity[];
    };
    rocketchat?: {
      enabled?: boolean;
      accounts?: RocketChatIdentity[];
    };
    ntfy?: {
      enabled?: boolean;
      accounts?: NtfyIdentity[];
    };
    gotify?: {
      enabled?: boolean;
      accounts?: GotifyIdentity[];
    };
    pumble?: {
      enabled?: boolean;
      accounts?: PumbleIdentity[];
    };
    flock?: {
      enabled?: boolean;
      accounts?: FlockIdentity[];
    };
    twist?: {
      enabled?: boolean;
      accounts?: TwistIdentity[];
    };
    dingtalk?: {
      enabled?: boolean;
      accounts?: DingTalkIdentity[];
    };
    zalo?: {
      enabled?: boolean;
      accounts?: ZaloIdentity[];
    };
  };
};

export type ModelRef = {
  providerID: string;
  modelID: string;
};

export type Config = {
  configPath: string;
  configFile: OpenCodeRouterConfigFile;
  opencodeUrl: string;
  opencodeDirectory: string;
  opencodeUsername?: string;
  opencodePassword?: string;
  model?: ModelRef;
  telegramBots: TelegramIdentity[];
  whatsappAccounts: WhatsAppIdentity[];
  discordBots: DiscordIdentity[];
  matrixAccounts: MatrixIdentity[];
  emailAccounts: EmailIdentity[];
  webhooksAccounts: WebhooksIdentity[];
  signalAccounts: SignalIdentity[];
  teamsAccounts: TeamsIdentity[];
  mattermostAccounts: MattermostIdentity[];
  googlechatAccounts: GoogleChatIdentity[];
  webexAccounts: WebexIdentity[];
  feishuAccounts: FeishuIdentity[];
  zulipAccounts: ZulipIdentity[];
  lineAccounts: LineIdentity[];
  viberAccounts: ViberIdentity[];
  facebookAccounts: FacebookIdentity[];
  mastodonAccounts: MastodonIdentity[];
  blueskyAccounts: BlueskyIdentity[];
  redditAccounts: RedditIdentity[];
  linkedinAccounts: LinkedInIdentity[];
  twitchAccounts: TwitchIdentity[];
  ircAccounts: IrcIdentity[];
  xmppAccounts: XmppIdentity[];
  guildedAccounts: GuildedIdentity[];
  revoltAccounts: RevoltIdentity[];
  keybaseAccounts: KeybaseIdentity[];
  discourseAccounts: DiscourseIdentity[];
  gitterAccounts: GitterIdentity[];
  threemaAccounts: ThreemaIdentity[];
  nostrAccounts: NostrIdentity[];
  mumbleAccounts: MumbleIdentity[];
  nextcloudtalkAccounts: NextcloudTalkIdentity[];
  rocketchatAccounts: RocketChatIdentity[];
  ntfyAccounts: NtfyIdentity[];
  gotifyAccounts: GotifyIdentity[];
  pumbleAccounts: PumbleIdentity[];
  flockAccounts: FlockIdentity[];
  twistAccounts: TwistIdentity[];
  dingtalkAccounts: DingTalkIdentity[];
  zaloAccounts: ZaloIdentity[];
  slackApps: SlackIdentity[];
  dataDir: string;
  dbPath: string;
  logFile: string;
  toolUpdatesEnabled: boolean;
  groupsEnabled: boolean;
  permissionMode: "allow" | "deny";
  toolOutputLimit: number;
  healthPort?: number;
  logLevel: string;
};

type EnvLike = NodeJS.ProcessEnv;

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function parseInteger(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseModel(value: string | undefined): ModelRef | undefined {
  if (!value?.trim()) return undefined;
  const parts = value.trim().split("/");
  if (parts.length < 2) return undefined;
  const providerID = parts[0];
  const modelID = parts.slice(1).join("/");
  if (!providerID || !modelID) return undefined;
  return { providerID, modelID };
}

function expandHome(value: string): string {
  if (!value.startsWith("~/")) return value;
  return path.join(os.homedir(), value.slice(2));
}

function resolveConfigPath(dataDir: string, env: EnvLike): string {
  const override = env.OPENCODE_ROUTER_CONFIG_PATH?.trim();
  if (override) return expandHome(override);
  return path.join(dataDir, "opencode-router.json");
}

export function readConfigFile(configPath: string): { exists: boolean; config: OpenCodeRouterConfigFile } {
  try {
    const raw = fs.readFileSync(configPath, "utf-8");
    const parsed = JSON.parse(raw) as OpenCodeRouterConfigFile;
    return { exists: true, config: parsed };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { exists: false, config: { version: 1 } };
    }
    throw error;
  }
}

export function writeConfigFile(configPath: string, config: OpenCodeRouterConfigFile) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n", "utf-8");
}

function normalizeId(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const safe = trimmed.replace(/[^a-zA-Z0-9_.-]+/g, "-");
  return safe.replace(/^-+|-+$/g, "").slice(0, 48) || "default";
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

function coerceTelegramBots(file: OpenCodeRouterConfigFile): TelegramIdentity[] {
  const telegram = file.channels?.telegram;
  const bots = Array.isArray((telegram as any)?.bots) ? ((telegram as any).bots as unknown[]) : [];
  const normalized: TelegramIdentity[] = [];
  for (const entry of bots) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const token = typeof record.token === "string" ? record.token.trim() : "";
    if (!token) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    const access = normalizeTelegramAccess(record.access);
    const pairingCodeHash = normalizePairingCodeHash(record.pairingCodeHash);
    normalized.push({
      id,
      token,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
      ...(access === "private" ? { access, ...(pairingCodeHash ? { pairingCodeHash } : {}) } : { access: "public" }),
    });
  }
  if (normalized.length) return normalized;

  // Legacy single-bot migration (in-memory).
  const legacyToken = typeof (telegram as any)?.token === "string" ? String((telegram as any).token).trim() : "";
  if (legacyToken) {
    return [{ id: "default", token: legacyToken, enabled: true }];
  }
  return [];
}

function coerceSlackApps(file: OpenCodeRouterConfigFile): SlackIdentity[] {
  const slack = file.channels?.slack;
  const apps = Array.isArray((slack as any)?.apps) ? ((slack as any).apps as unknown[]) : [];
  const normalized: SlackIdentity[] = [];
  for (const entry of apps) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const botToken = typeof record.botToken === "string" ? record.botToken.trim() : "";
    const appToken = typeof record.appToken === "string" ? record.appToken.trim() : "";
    if (!botToken || !appToken) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      botToken,
      appToken,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  if (normalized.length) return normalized;

  // Legacy single-app migration (in-memory).
  const legacyBot = typeof (slack as any)?.botToken === "string" ? String((slack as any).botToken).trim() : "";
  const legacyApp = typeof (slack as any)?.appToken === "string" ? String((slack as any).appToken).trim() : "";
  if (legacyBot && legacyApp) {
    return [{ id: "default", botToken: legacyBot, appToken: legacyApp, enabled: true }];
  }
  return [];
}

function coerceWhatsAppAccounts(file: OpenCodeRouterConfigFile): WhatsAppIdentity[] {
  const whatsapp = file.channels?.whatsapp;
  const accounts = Array.isArray((whatsapp as any)?.accounts) ? ((whatsapp as any).accounts as unknown[]) : [];
  const normalized: WhatsAppIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    const authDir = typeof record.authDir === "string" ? record.authDir.trim() : "";
    normalized.push({
      id,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
      ...(authDir ? { authDir } : {}),
    });
  }
  return normalized;
}

function coerceDiscordBots(file: OpenCodeRouterConfigFile): DiscordIdentity[] {
  const discord = file.channels?.discord;
  const bots = Array.isArray((discord as any)?.bots) ? ((discord as any).bots as unknown[]) : [];
  const normalized: DiscordIdentity[] = [];
  for (const entry of bots) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const token = typeof record.token === "string" ? record.token.trim() : "";
    if (!token) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      token,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceMatrixAccounts(file: OpenCodeRouterConfigFile): MatrixIdentity[] {
  const matrix = file.channels?.matrix;
  const accounts = Array.isArray((matrix as any)?.accounts) ? ((matrix as any).accounts as unknown[]) : [];
  const normalized: MatrixIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const homeserverUrl = typeof record.homeserverUrl === "string" ? record.homeserverUrl.trim() : "";
    const accessToken = typeof record.accessToken === "string" ? record.accessToken.trim() : "";
    if (!homeserverUrl || !accessToken) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const userId = typeof record.userId === "string" ? record.userId.trim() : "";
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      homeserverUrl,
      accessToken,
      ...(userId ? { userId } : {}),
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceEmailAccounts(file: OpenCodeRouterConfigFile): EmailIdentity[] {
  const email = file.channels?.email;
  const accounts = Array.isArray((email as any)?.accounts) ? ((email as any).accounts as unknown[]) : [];
  const normalized: EmailIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const smtpHost = typeof record.smtpHost === "string" ? record.smtpHost.trim() : "";
    const smtpPortRaw = typeof record.smtpPort === "number" ? record.smtpPort : Number(record.smtpPort);
    const smtpPort = Number.isFinite(smtpPortRaw) ? Math.max(1, Math.min(65535, Math.trunc(smtpPortRaw))) : 0;
    const smtpUser = typeof record.smtpUser === "string" ? record.smtpUser.trim() : "";
    const smtpPass = typeof record.smtpPass === "string" ? record.smtpPass.trim() : "";
    const fromAddress = typeof record.fromAddress === "string" ? record.fromAddress.trim() : "";
    if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) continue;

    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    const imapHost = typeof record.imapHost === "string" ? record.imapHost.trim() : "";
    const imapPortRaw = typeof record.imapPort === "number" ? record.imapPort : Number(record.imapPort);
    const imapPort = Number.isFinite(imapPortRaw) ? Math.max(1, Math.min(65535, Math.trunc(imapPortRaw))) : undefined;
    const imapUser = typeof record.imapUser === "string" ? record.imapUser.trim() : "";
    const imapPass = typeof record.imapPass === "string" ? record.imapPass.trim() : "";

    normalized.push({
      id,
      smtpHost,
      smtpPort,
      smtpSecure: record.smtpSecure === true,
      smtpUser,
      smtpPass,
      fromAddress,
      ...(imapHost ? { imapHost } : {}),
      ...(imapPort ? { imapPort } : {}),
      imapSecure: record.imapSecure === true,
      ...(imapUser ? { imapUser } : {}),
      ...(imapPass ? { imapPass } : {}),
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceWebhooksAccounts(file: OpenCodeRouterConfigFile): WebhooksIdentity[] {
  const webhooks = file.channels?.webhooks;
  const accounts = Array.isArray((webhooks as any)?.accounts) ? ((webhooks as any).accounts as unknown[]) : [];
  const normalized: WebhooksIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const endpointUrl = typeof record.endpointUrl === "string" ? record.endpointUrl.trim() : "";
    if (!endpointUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const authHeader = typeof record.authHeader === "string" ? record.authHeader.trim() : "";
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      endpointUrl,
      ...(authHeader ? { authHeader } : {}),
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceSignalAccounts(file: OpenCodeRouterConfigFile): SignalIdentity[] {
  const signal = file.channels?.signal;
  const accounts = Array.isArray((signal as any)?.accounts) ? ((signal as any).accounts as unknown[]) : [];
  const normalized: SignalIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const endpointUrl = typeof record.endpointUrl === "string" ? record.endpointUrl.trim() : "";
    const number = typeof record.number === "string" ? record.number.trim() : "";
    if (!endpointUrl || !number) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const authToken = typeof record.authToken === "string" ? record.authToken.trim() : "";
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      endpointUrl,
      number,
      ...(authToken ? { authToken } : {}),
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceTeamsAccounts(file: OpenCodeRouterConfigFile): TeamsIdentity[] {
  const teams = file.channels?.teams;
  const accounts = Array.isArray((teams as any)?.accounts) ? ((teams as any).accounts as unknown[]) : [];
  const normalized: TeamsIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceMattermostAccounts(file: OpenCodeRouterConfigFile): MattermostIdentity[] {
  const mattermost = file.channels?.mattermost;
  const accounts = Array.isArray((mattermost as any)?.accounts) ? ((mattermost as any).accounts as unknown[]) : [];
  const normalized: MattermostIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceGoogleChatAccounts(file: OpenCodeRouterConfigFile): GoogleChatIdentity[] {
  const googlechat = file.channels?.googlechat;
  const accounts = Array.isArray((googlechat as any)?.accounts) ? ((googlechat as any).accounts as unknown[]) : [];
  const normalized: GoogleChatIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceWebexAccounts(file: OpenCodeRouterConfigFile): WebexIdentity[] {
  const webex = file.channels?.webex;
  const accounts = Array.isArray((webex as any)?.accounts) ? ((webex as any).accounts as unknown[]) : [];
  const normalized: WebexIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceFeishuAccounts(file: OpenCodeRouterConfigFile): FeishuIdentity[] {
  const feishu = file.channels?.feishu;
  const accounts = Array.isArray((feishu as any)?.accounts) ? ((feishu as any).accounts as unknown[]) : [];
  const normalized: FeishuIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceZulipAccounts(file: OpenCodeRouterConfigFile): ZulipIdentity[] {
  const zulip = file.channels?.zulip;
  const accounts = Array.isArray((zulip as any)?.accounts) ? ((zulip as any).accounts as unknown[]) : [];
  const normalized: ZulipIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceLineAccounts(file: OpenCodeRouterConfigFile): LineIdentity[] {
  const line = file.channels?.line;
  const accounts = Array.isArray((line as any)?.accounts) ? ((line as any).accounts as unknown[]) : [];
  const normalized: LineIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceViberAccounts(file: OpenCodeRouterConfigFile): ViberIdentity[] {
  const viber = file.channels?.viber;
  const accounts = Array.isArray((viber as any)?.accounts) ? ((viber as any).accounts as unknown[]) : [];
  const normalized: ViberIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceFacebookAccounts(file: OpenCodeRouterConfigFile): FacebookIdentity[] {
  const facebook = file.channels?.facebook;
  const accounts = Array.isArray((facebook as any)?.accounts) ? ((facebook as any).accounts as unknown[]) : [];
  const normalized: FacebookIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceMastodonAccounts(file: OpenCodeRouterConfigFile): MastodonIdentity[] {
  const mastodon = file.channels?.mastodon;
  const accounts = Array.isArray((mastodon as any)?.accounts) ? ((mastodon as any).accounts as unknown[]) : [];
  const normalized: MastodonIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceBlueskyAccounts(file: OpenCodeRouterConfigFile): BlueskyIdentity[] {
  const bluesky = file.channels?.bluesky;
  const accounts = Array.isArray((bluesky as any)?.accounts) ? ((bluesky as any).accounts as unknown[]) : [];
  const normalized: BlueskyIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceRedditAccounts(file: OpenCodeRouterConfigFile): RedditIdentity[] {
  const reddit = file.channels?.reddit;
  const accounts = Array.isArray((reddit as any)?.accounts) ? ((reddit as any).accounts as unknown[]) : [];
  const normalized: RedditIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceLinkedInAccounts(file: OpenCodeRouterConfigFile): LinkedInIdentity[] {
  const linkedin = file.channels?.linkedin;
  const accounts = Array.isArray((linkedin as any)?.accounts) ? ((linkedin as any).accounts as unknown[]) : [];
  const normalized: LinkedInIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceTwitchAccounts(file: OpenCodeRouterConfigFile): TwitchIdentity[] {
  const twitch = file.channels?.twitch;
  const accounts = Array.isArray((twitch as any)?.accounts) ? ((twitch as any).accounts as unknown[]) : [];
  const normalized: TwitchIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceIrcAccounts(file: OpenCodeRouterConfigFile): IrcIdentity[] {
  const irc = file.channels?.irc;
  const accounts = Array.isArray((irc as any)?.accounts) ? ((irc as any).accounts as unknown[]) : [];
  const normalized: IrcIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceXmppAccounts(file: OpenCodeRouterConfigFile): XmppIdentity[] {
  const xmpp = file.channels?.xmpp;
  const accounts = Array.isArray((xmpp as any)?.accounts) ? ((xmpp as any).accounts as unknown[]) : [];
  const normalized: XmppIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceGuildedAccounts(file: OpenCodeRouterConfigFile): GuildedIdentity[] {
  const guilded = file.channels?.guilded;
  const accounts = Array.isArray((guilded as any)?.accounts) ? ((guilded as any).accounts as unknown[]) : [];
  const normalized: GuildedIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceRevoltAccounts(file: OpenCodeRouterConfigFile): RevoltIdentity[] {
  const revolt = file.channels?.revolt;
  const accounts = Array.isArray((revolt as any)?.accounts) ? ((revolt as any).accounts as unknown[]) : [];
  const normalized: RevoltIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceKeybaseAccounts(file: OpenCodeRouterConfigFile): KeybaseIdentity[] {
  const keybase = file.channels?.keybase;
  const accounts = Array.isArray((keybase as any)?.accounts) ? ((keybase as any).accounts as unknown[]) : [];
  const normalized: KeybaseIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceDiscourseAccounts(file: OpenCodeRouterConfigFile): DiscourseIdentity[] {
  const discourse = file.channels?.discourse;
  const accounts = Array.isArray((discourse as any)?.accounts) ? ((discourse as any).accounts as unknown[]) : [];
  const normalized: DiscourseIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceGitterAccounts(file: OpenCodeRouterConfigFile): GitterIdentity[] {
  const gitter = file.channels?.gitter;
  const accounts = Array.isArray((gitter as any)?.accounts) ? ((gitter as any).accounts as unknown[]) : [];
  const normalized: GitterIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceThreemaAccounts(file: OpenCodeRouterConfigFile): ThreemaIdentity[] {
  const threema = file.channels?.threema;
  const accounts = Array.isArray((threema as any)?.accounts) ? ((threema as any).accounts as unknown[]) : [];
  const normalized: ThreemaIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceNostrAccounts(file: OpenCodeRouterConfigFile): NostrIdentity[] {
  const nostr = file.channels?.nostr;
  const accounts = Array.isArray((nostr as any)?.accounts) ? ((nostr as any).accounts as unknown[]) : [];
  const normalized: NostrIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({
      id,
      webhookUrl,
      enabled: record.enabled === undefined ? true : record.enabled === true,
      ...(directory ? { directory } : {}),
    });
  }
  return normalized;
}

function coerceMumbleAccounts(file: OpenCodeRouterConfigFile): MumbleIdentity[] {
  const mumble = file.channels?.mumble;
  const accounts = Array.isArray((mumble as any)?.accounts) ? ((mumble as any).accounts as unknown[]) : [];
  const normalized: MumbleIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceNextcloudTalkAccounts(file: OpenCodeRouterConfigFile): NextcloudTalkIdentity[] {
  const nextcloudtalk = file.channels?.nextcloudtalk;
  const accounts = Array.isArray((nextcloudtalk as any)?.accounts) ? ((nextcloudtalk as any).accounts as unknown[]) : [];
  const normalized: NextcloudTalkIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceRocketChatAccounts(file: OpenCodeRouterConfigFile): RocketChatIdentity[] {
  const rocketchat = file.channels?.rocketchat;
  const accounts = Array.isArray((rocketchat as any)?.accounts) ? ((rocketchat as any).accounts as unknown[]) : [];
  const normalized: RocketChatIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceNtfyAccounts(file: OpenCodeRouterConfigFile): NtfyIdentity[] {
  const ntfy = file.channels?.ntfy;
  const accounts = Array.isArray((ntfy as any)?.accounts) ? ((ntfy as any).accounts as unknown[]) : [];
  const normalized: NtfyIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceGotifyAccounts(file: OpenCodeRouterConfigFile): GotifyIdentity[] {
  const gotify = file.channels?.gotify;
  const accounts = Array.isArray((gotify as any)?.accounts) ? ((gotify as any).accounts as unknown[]) : [];
  const normalized: GotifyIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coercePumbleAccounts(file: OpenCodeRouterConfigFile): PumbleIdentity[] {
  const pumble = file.channels?.pumble;
  const accounts = Array.isArray((pumble as any)?.accounts) ? ((pumble as any).accounts as unknown[]) : [];
  const normalized: PumbleIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceFlockAccounts(file: OpenCodeRouterConfigFile): FlockIdentity[] {
  const flock = file.channels?.flock;
  const accounts = Array.isArray((flock as any)?.accounts) ? ((flock as any).accounts as unknown[]) : [];
  const normalized: FlockIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceTwistAccounts(file: OpenCodeRouterConfigFile): TwistIdentity[] {
  const twist = file.channels?.twist;
  const accounts = Array.isArray((twist as any)?.accounts) ? ((twist as any).accounts as unknown[]) : [];
  const normalized: TwistIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceDingTalkAccounts(file: OpenCodeRouterConfigFile): DingTalkIdentity[] {
  const dingtalk = file.channels?.dingtalk;
  const accounts = Array.isArray((dingtalk as any)?.accounts) ? ((dingtalk as any).accounts as unknown[]) : [];
  const normalized: DingTalkIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

function coerceZaloAccounts(file: OpenCodeRouterConfigFile): ZaloIdentity[] {
  const zalo = file.channels?.zalo;
  const accounts = Array.isArray((zalo as any)?.accounts) ? ((zalo as any).accounts as unknown[]) : [];
  const normalized: ZaloIdentity[] = [];
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const webhookUrl = typeof record.webhookUrl === "string" ? record.webhookUrl.trim() : "";
    if (!webhookUrl) continue;
    const id = normalizeId(typeof record.id === "string" ? record.id : "default");
    const directory = typeof record.directory === "string" ? record.directory.trim() : "";
    normalized.push({ id, webhookUrl, enabled: record.enabled === undefined ? true : record.enabled === true, ...(directory ? { directory } : {}) });
  }
  return normalized;
}

export function loadConfig(
  env: EnvLike = process.env,
  options: { requireOpencode?: boolean } = {},
): Config {
  const requireOpencode = options.requireOpencode ?? false;

  const defaultDataDir = path.join(os.homedir(), ".openwork", "opencode-router");
  const dataDir = expandHome(env.OPENCODE_ROUTER_DATA_DIR ?? defaultDataDir);
  const dbPath = expandHome(env.OPENCODE_ROUTER_DB_PATH ?? path.join(dataDir, "opencode-router.db"));
  const logFile = expandHome(env.OPENCODE_ROUTER_LOG_FILE ?? path.join(dataDir, "logs", "opencode-router.log"));
  const configPath = resolveConfigPath(dataDir, env);
  let { config: configFile } = readConfigFile(configPath);
  const opencodeDirectory = env.OPENCODE_DIRECTORY?.trim() || configFile.opencodeDirectory || "";
  if (!opencodeDirectory && requireOpencode) {
    throw new Error("OPENCODE_DIRECTORY is required");
  }
  const resolvedDirectory = opencodeDirectory || process.cwd();

  const toolOutputLimit = parseInteger(env.TOOL_OUTPUT_LIMIT) ?? 1200;
  const permissionMode = env.PERMISSION_MODE?.toLowerCase() === "deny" ? "deny" : "allow";

  // Identities are loaded from config. Env vars are still supported as a convenience
  // for single-identity setups.
  const telegramBots = coerceTelegramBots(configFile);
  const whatsappAccounts = coerceWhatsAppAccounts(configFile);
  const discordBots = coerceDiscordBots(configFile);
  const matrixAccounts = coerceMatrixAccounts(configFile);
  const emailAccounts = coerceEmailAccounts(configFile);
  const webhooksAccounts = coerceWebhooksAccounts(configFile);
  const signalAccounts = coerceSignalAccounts(configFile);
  const teamsAccounts = coerceTeamsAccounts(configFile);
  const mattermostAccounts = coerceMattermostAccounts(configFile);
  const googlechatAccounts = coerceGoogleChatAccounts(configFile);
  const webexAccounts = coerceWebexAccounts(configFile);
  const feishuAccounts = coerceFeishuAccounts(configFile);
  const zulipAccounts = coerceZulipAccounts(configFile);
  const lineAccounts = coerceLineAccounts(configFile);
  const viberAccounts = coerceViberAccounts(configFile);
  const facebookAccounts = coerceFacebookAccounts(configFile);
  const mastodonAccounts = coerceMastodonAccounts(configFile);
  const blueskyAccounts = coerceBlueskyAccounts(configFile);
  const redditAccounts = coerceRedditAccounts(configFile);
  const linkedinAccounts = coerceLinkedInAccounts(configFile);
  const twitchAccounts = coerceTwitchAccounts(configFile);
  const ircAccounts = coerceIrcAccounts(configFile);
  const xmppAccounts = coerceXmppAccounts(configFile);
  const guildedAccounts = coerceGuildedAccounts(configFile);
  const revoltAccounts = coerceRevoltAccounts(configFile);
  const keybaseAccounts = coerceKeybaseAccounts(configFile);
  const discourseAccounts = coerceDiscourseAccounts(configFile);
  const gitterAccounts = coerceGitterAccounts(configFile);
  const threemaAccounts = coerceThreemaAccounts(configFile);
  const nostrAccounts = coerceNostrAccounts(configFile);
  const mumbleAccounts = coerceMumbleAccounts(configFile);
  const nextcloudtalkAccounts = coerceNextcloudTalkAccounts(configFile);
  const rocketchatAccounts = coerceRocketChatAccounts(configFile);
  const ntfyAccounts = coerceNtfyAccounts(configFile);
  const gotifyAccounts = coerceGotifyAccounts(configFile);
  const pumbleAccounts = coercePumbleAccounts(configFile);
  const flockAccounts = coerceFlockAccounts(configFile);
  const twistAccounts = coerceTwistAccounts(configFile);
  const dingtalkAccounts = coerceDingTalkAccounts(configFile);
  const zaloAccounts = coerceZaloAccounts(configFile);
  const slackApps = coerceSlackApps(configFile);

  const envTelegram = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  if (envTelegram && !telegramBots.some((bot) => bot.token === envTelegram)) {
    telegramBots.unshift({ id: "env", token: envTelegram, enabled: true });
  }
  const envSlackBot = env.SLACK_BOT_TOKEN?.trim() ?? "";
  const envSlackApp = env.SLACK_APP_TOKEN?.trim() ?? "";
  if (envSlackBot && envSlackApp && !slackApps.some((app) => app.botToken === envSlackBot && app.appToken === envSlackApp)) {
    slackApps.unshift({ id: "env", botToken: envSlackBot, appToken: envSlackApp, enabled: true });
  }
  const envWhatsappEnabled = parseBoolean(env.WHATSAPP_ENABLED, false);
  if (envWhatsappEnabled && !whatsappAccounts.some((account) => account.id === "default")) {
    whatsappAccounts.unshift({ id: "default", enabled: true });
  }
  const envDiscord = env.DISCORD_BOT_TOKEN?.trim() ?? "";
  if (envDiscord && !discordBots.some((bot) => bot.token === envDiscord)) {
    discordBots.unshift({ id: "env", token: envDiscord, enabled: true });
  }
  const envMatrixHomeserver = env.MATRIX_HOMESERVER_URL?.trim() ?? "";
  const envMatrixToken = env.MATRIX_ACCESS_TOKEN?.trim() ?? "";
  const envMatrixUserId = env.MATRIX_USER_ID?.trim() ?? "";
  if (envMatrixHomeserver && envMatrixToken && !matrixAccounts.some((a) => a.homeserverUrl === envMatrixHomeserver && a.accessToken === envMatrixToken)) {
    matrixAccounts.unshift({
      id: "env",
      homeserverUrl: envMatrixHomeserver,
      accessToken: envMatrixToken,
      ...(envMatrixUserId ? { userId: envMatrixUserId } : {}),
      enabled: true,
    });
  }
  const healthPort =
    parseInteger(env.OPENCODE_ROUTER_HEALTH_PORT) ??
    // Convenience alias (common on PaaS / local experiments)
    parseInteger(env.PORT) ??
    3005;
  const model = parseModel(env.OPENCODE_ROUTER_MODEL);

  const telegramEnabledDefault = configFile.channels?.telegram?.enabled ?? true;
  const whatsappEnabledDefault = configFile.channels?.whatsapp?.enabled ?? true;
  const discordEnabledDefault = configFile.channels?.discord?.enabled ?? true;
  const matrixEnabledDefault = configFile.channels?.matrix?.enabled ?? true;
  const emailEnabledDefault = configFile.channels?.email?.enabled ?? true;
  const webhooksEnabledDefault = configFile.channels?.webhooks?.enabled ?? true;
  const signalEnabledDefault = configFile.channels?.signal?.enabled ?? true;
  const teamsEnabledDefault = configFile.channels?.teams?.enabled ?? true;
  const mattermostEnabledDefault = configFile.channels?.mattermost?.enabled ?? true;
  const googlechatEnabledDefault = configFile.channels?.googlechat?.enabled ?? true;
  const webexEnabledDefault = configFile.channels?.webex?.enabled ?? true;
  const feishuEnabledDefault = configFile.channels?.feishu?.enabled ?? true;
  const zulipEnabledDefault = configFile.channels?.zulip?.enabled ?? true;
  const lineEnabledDefault = configFile.channels?.line?.enabled ?? true;
  const viberEnabledDefault = configFile.channels?.viber?.enabled ?? true;
  const facebookEnabledDefault = configFile.channels?.facebook?.enabled ?? true;
  const mastodonEnabledDefault = configFile.channels?.mastodon?.enabled ?? true;
  const blueskyEnabledDefault = configFile.channels?.bluesky?.enabled ?? true;
  const redditEnabledDefault = configFile.channels?.reddit?.enabled ?? true;
  const linkedinEnabledDefault = configFile.channels?.linkedin?.enabled ?? true;
  const twitchEnabledDefault = configFile.channels?.twitch?.enabled ?? true;
  const ircEnabledDefault = configFile.channels?.irc?.enabled ?? true;
  const xmppEnabledDefault = configFile.channels?.xmpp?.enabled ?? true;
  const guildedEnabledDefault = configFile.channels?.guilded?.enabled ?? true;
  const revoltEnabledDefault = configFile.channels?.revolt?.enabled ?? true;
  const keybaseEnabledDefault = configFile.channels?.keybase?.enabled ?? true;
  const discourseEnabledDefault = configFile.channels?.discourse?.enabled ?? true;
  const gitterEnabledDefault = configFile.channels?.gitter?.enabled ?? true;
  const threemaEnabledDefault = configFile.channels?.threema?.enabled ?? true;
  const nostrEnabledDefault = configFile.channels?.nostr?.enabled ?? true;
  const mumbleEnabledDefault = configFile.channels?.mumble?.enabled ?? true;
  const nextcloudtalkEnabledDefault = configFile.channels?.nextcloudtalk?.enabled ?? true;
  const rocketchatEnabledDefault = configFile.channels?.rocketchat?.enabled ?? true;
  const ntfyEnabledDefault = configFile.channels?.ntfy?.enabled ?? true;
  const gotifyEnabledDefault = configFile.channels?.gotify?.enabled ?? true;
  const pumbleEnabledDefault = configFile.channels?.pumble?.enabled ?? true;
  const flockEnabledDefault = configFile.channels?.flock?.enabled ?? true;
  const twistEnabledDefault = configFile.channels?.twist?.enabled ?? true;
  const dingtalkEnabledDefault = configFile.channels?.dingtalk?.enabled ?? true;
  const zaloEnabledDefault = configFile.channels?.zalo?.enabled ?? true;
  const slackEnabledDefault = configFile.channels?.slack?.enabled ?? true;

  return {
    configPath,
    configFile,
    opencodeUrl: env.OPENCODE_URL?.trim() || configFile.opencodeUrl || "http://127.0.0.1:4096",
    opencodeDirectory: resolvedDirectory,
    opencodeUsername: env.OPENCODE_SERVER_USERNAME?.trim() || undefined,
    opencodePassword: env.OPENCODE_SERVER_PASSWORD?.trim() || undefined,
    model,
    telegramBots: telegramBots.map((bot) => ({ ...bot, enabled: bot.enabled !== false && parseBoolean(env.TELEGRAM_ENABLED, telegramEnabledDefault) })),
    whatsappAccounts: whatsappAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.WHATSAPP_ENABLED, whatsappEnabledDefault),
    })),
    discordBots: discordBots.map((bot) => ({
      ...bot,
      enabled: bot.enabled !== false && parseBoolean(env.DISCORD_ENABLED, discordEnabledDefault),
    })),
    matrixAccounts: matrixAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.MATRIX_ENABLED, matrixEnabledDefault),
    })),
    emailAccounts: emailAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.EMAIL_ENABLED, emailEnabledDefault),
    })),
    webhooksAccounts: webhooksAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.WEBHOOKS_ENABLED, webhooksEnabledDefault),
    })),
    signalAccounts: signalAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.SIGNAL_ENABLED, signalEnabledDefault),
    })),
    teamsAccounts: teamsAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.TEAMS_ENABLED, teamsEnabledDefault),
    })),
    mattermostAccounts: mattermostAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.MATTERMOST_ENABLED, mattermostEnabledDefault),
    })),
    googlechatAccounts: googlechatAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.GOOGLECHAT_ENABLED, googlechatEnabledDefault),
    })),
    webexAccounts: webexAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.WEBEX_ENABLED, webexEnabledDefault),
    })),
    feishuAccounts: feishuAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.FEISHU_ENABLED, feishuEnabledDefault),
    })),
    zulipAccounts: zulipAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.ZULIP_ENABLED, zulipEnabledDefault),
    })),
    lineAccounts: lineAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.LINE_ENABLED, lineEnabledDefault),
    })),
    viberAccounts: viberAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.VIBER_ENABLED, viberEnabledDefault),
    })),
    facebookAccounts: facebookAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.FACEBOOK_ENABLED, facebookEnabledDefault),
    })),
    mastodonAccounts: mastodonAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.MASTODON_ENABLED, mastodonEnabledDefault),
    })),
    blueskyAccounts: blueskyAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.BLUESKY_ENABLED, blueskyEnabledDefault),
    })),
    redditAccounts: redditAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.REDDIT_ENABLED, redditEnabledDefault),
    })),
    linkedinAccounts: linkedinAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.LINKEDIN_ENABLED, linkedinEnabledDefault),
    })),
    twitchAccounts: twitchAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.TWITCH_ENABLED, twitchEnabledDefault),
    })),
    ircAccounts: ircAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.IRC_ENABLED, ircEnabledDefault),
    })),
    xmppAccounts: xmppAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.XMPP_ENABLED, xmppEnabledDefault),
    })),
    guildedAccounts: guildedAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.GUILDED_ENABLED, guildedEnabledDefault),
    })),
    revoltAccounts: revoltAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.REVOLT_ENABLED, revoltEnabledDefault),
    })),
    keybaseAccounts: keybaseAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.KEYBASE_ENABLED, keybaseEnabledDefault),
    })),
    discourseAccounts: discourseAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.DISCOURSE_ENABLED, discourseEnabledDefault),
    })),
    gitterAccounts: gitterAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.GITTER_ENABLED, gitterEnabledDefault),
    })),
    threemaAccounts: threemaAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.THREEMA_ENABLED, threemaEnabledDefault),
    })),
    nostrAccounts: nostrAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.NOSTR_ENABLED, nostrEnabledDefault),
    })),
    mumbleAccounts: mumbleAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.MUMBLE_ENABLED, mumbleEnabledDefault),
    })),
    nextcloudtalkAccounts: nextcloudtalkAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.NEXTCLOUDTALK_ENABLED, nextcloudtalkEnabledDefault),
    })),
    rocketchatAccounts: rocketchatAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.ROCKETCHAT_ENABLED, rocketchatEnabledDefault),
    })),
    ntfyAccounts: ntfyAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.NTFY_ENABLED, ntfyEnabledDefault),
    })),
    gotifyAccounts: gotifyAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.GOTIFY_ENABLED, gotifyEnabledDefault),
    })),
    pumbleAccounts: pumbleAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.PUMBLE_ENABLED, pumbleEnabledDefault),
    })),
    flockAccounts: flockAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.FLOCK_ENABLED, flockEnabledDefault),
    })),
    twistAccounts: twistAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.TWIST_ENABLED, twistEnabledDefault),
    })),
    dingtalkAccounts: dingtalkAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.DINGTALK_ENABLED, dingtalkEnabledDefault),
    })),
    zaloAccounts: zaloAccounts.map((account) => ({
      ...account,
      enabled: account.enabled !== false && parseBoolean(env.ZALO_ENABLED, zaloEnabledDefault),
    })),
    slackApps: slackApps.map((app) => ({
      ...app,
      enabled: app.enabled !== false && parseBoolean(env.SLACK_ENABLED, slackEnabledDefault),
    })),
    dataDir,
    dbPath,
    logFile,
    toolUpdatesEnabled: parseBoolean(env.TOOL_UPDATES_ENABLED, false),
    groupsEnabled: parseBoolean(env.GROUPS_ENABLED, configFile.groupsEnabled ?? false),
    permissionMode,
    toolOutputLimit,
    healthPort,
    logLevel: env.LOG_LEVEL?.trim() || "info",
  };
}
