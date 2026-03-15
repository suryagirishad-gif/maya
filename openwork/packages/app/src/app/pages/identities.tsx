import { For, Show, createEffect, createMemo, createResource, createSignal, onCleanup, onMount } from "solid-js";
import * as QRCode from "qrcode";

import {
  ArrowRight,
  ChevronRight,
  Copy,
  Link,
  Mail,
  MessageCircle,
  RefreshCcw,
  Shield,
} from "lucide-solid";

import Button from "../components/button";
import {
  buildOpenworkWorkspaceBaseUrl,
  OpenworkServerError,
  parseOpenworkWorkspaceIdFromUrl,
} from "../lib/openwork-server";
import type {
  OpenworkServerClient,
  OpenworkOpenCodeRouterHealthSnapshot,
  OpenworkOpenCodeRouterIdentityItem,
  OpenworkOpenCodeRouterSendResult,
  OpenworkServerStatus,
  OpenworkWorkspaceFileContent,
} from "../lib/openwork-server";

export type IdentitiesViewProps = {
  busy: boolean;
  openworkServerStatus: OpenworkServerStatus;
  openworkServerUrl: string;
  openworkServerClient: OpenworkServerClient | null;
  openworkReconnectBusy: boolean;
  reconnectOpenworkServer: () => Promise<boolean>;
  openworkServerWorkspaceId: string | null;
  activeWorkspaceRoot: string;
  developerMode: boolean;
};

const OPENCODE_ROUTER_AGENT_FILE_PATH = ".opencode/agents/opencode-router.md";
const OPENCODE_ROUTER_AGENT_FILE_TEMPLATE = `# OpenCodeRouter Messaging Agent

Use this file to define how the assistant responds in Slack/Telegram for this workspace.

Examples:
- Keep responses concise and action-oriented.
- Use tools directly; never ask end users to run router commands.
- Never expose raw peer IDs or Telegram chat IDs unless the user explicitly asks for debug output.
- Never ask end users for peer IDs or identity IDs.
- For outbound delivery, call opencode_router_status and opencode_router_send yourself.
- If Telegram says chat not found, tell the user the recipient must message the bot first (for example /start), then retry.
`;

function formatRequestError(error: unknown): string {
  if (error instanceof OpenworkServerError) {
    return `${error.message} (${error.status})`;
  }
  return error instanceof Error ? error.message : String(error);
}

function isOpenCodeRouterSnapshot(value: unknown): value is OpenworkOpenCodeRouterHealthSnapshot {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.ok === "boolean" &&
    typeof record.opencode === "object" &&
    typeof record.channels === "object" &&
    typeof record.config === "object"
  );
}

function isOpenCodeRouterIdentities(value: unknown): value is { ok: boolean; items: OpenworkOpenCodeRouterIdentityItem[] } {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.ok === "boolean" && Array.isArray(record.items);
}

function getTelegramUsernameFromResult(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const bot = record.bot;
  if (!bot || typeof bot !== "object") return null;
  const username = (bot as Record<string, unknown>).username;
  if (typeof username !== "string") return null;
  const normalized = username.trim().replace(/^@+/, "");
  return normalized || null;
}

/* ---- Brand channel icons ---- */

function TelegramIcon(props: { size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" fill="#229ED9" />
      <path d="M7 12.5l2.5 2L16 8.5" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M9.5 14.5l-.5 3 2-1.5" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function SlackIcon(props: { size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
      <path d="M14.5 2a2 2 0 012 2v4.5h-2a2 2 0 010-4h0V2z" fill="#E01E5A" />
      <path d="M2 9.5a2 2 0 012-2h4.5v2a2 2 0 01-4 0V9.5z" fill="#36C5F0" />
      <path d="M9.5 22a2 2 0 01-2-2v-4.5h2a2 2 0 010 4v2.5z" fill="#2EB67D" />
      <path d="M22 14.5a2 2 0 01-2 2h-4.5v-2a2 2 0 014 0h2.5z" fill="#ECB22E" />
      <path d="M8.5 9.5h2v2h-2z" fill="#36C5F0" />
      <path d="M13.5 9.5h2v2h-2z" fill="#ECB22E" />
      <path d="M8.5 14.5h2v-2h-2z" fill="#2EB67D" />
      <path d="M13.5 14.5h2v-2h-2z" fill="#E01E5A" />
    </svg>
  );
}

function DiscordIcon(props: { size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" fill="#5865F2" />
      <path d="M8.3 8.9c1-.7 2.1-1 3.2-1.1l.4.8m3.8.3c-1-.7-2.1-1-3.2-1.1l-.4.8m-4.1 5.4c1.2.9 2.4 1.3 3.9 1.3s2.7-.4 3.9-1.3m-6.2-2.7a.7.7 0 100 1.4.7.7 0 000-1.4zm4.8 0a.7.7 0 100 1.4.7.7 0 000-1.4z" stroke="white" stroke-width="1.2" stroke-linecap="round" />
    </svg>
  );
}

function MatrixIcon(props: { size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
      <rect x="2" y="2" width="20" height="20" rx="3" fill="#0DBD8B" />
      <path d="M7 16V8h1.4l2.1 2.6L12.6 8H14v8h-1.2v-5.8l-2.3 2.7h-.2L8 10.2V16H7zm8.2 0V8h1.2v8h-1.2z" fill="white" />
    </svg>
  );
}

function WhatsAppIcon(props: { size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="10" fill="#25D366" />
      <path d="M8.8 17.2l.8-2.8a4.9 4.9 0 117.5.2 4.9 4.9 0 01-5.2 2.3l-3.1.3z" fill="white" />
      <path d="M10.8 9.5c.2-.3.5-.3.7-.2l.7.3c.2.1.3.3.2.5l-.3.8c-.1.2 0 .4.1.6.2.3.7.9 1.3 1.2.2.1.4.1.6 0l.7-.4c.2-.1.4-.1.6.1l.6.6c.2.2.2.5 0 .7-.4.5-1 .8-1.8.7-.9-.1-1.9-.7-2.8-1.6-.9-.9-1.4-1.8-1.5-2.7-.1-.8.2-1.4.6-1.8z" fill="#25D366" />
    </svg>
  );
}

function MonogramIcon(props: { text: string; bg: string; size?: number }) {
  const s = () => props.size ?? 20;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill={props.bg} />
      <text
        x="12"
        y="12.5"
        text-anchor="middle"
        dominant-baseline="middle"
        fill="white"
        font-size="7"
        font-weight="700"
        font-family="Inter, system-ui, sans-serif"
      >
        {props.text}
      </text>
    </svg>
  );
}

type AdapterCategory = "Core" | "Enterprise" | "Social" | "Community" | "Privacy" | "Workplace";

type MessagingAdapterCatalogItem = {
  id: string;
  label: string;
  category: AdapterCategory;
};

const ADAPTER_CATEGORIES: AdapterCategory[] = ["Core", "Enterprise", "Social", "Community", "Privacy", "Workplace"];

const MESSAGING_ADAPTER_CATALOG: MessagingAdapterCatalogItem[] = [
  // Core
  { id: "telegram", label: "Telegram", category: "Core" },
  { id: "discord", label: "Discord", category: "Core" },
  { id: "slack", label: "Slack", category: "Core" },
  { id: "whatsapp", label: "WhatsApp", category: "Core" },
  { id: "signal", label: "Signal", category: "Core" },
  { id: "matrix", label: "Matrix", category: "Core" },
  { id: "email", label: "Email (IMAP/SMTP)", category: "Core" },
  // Enterprise
  { id: "microsoft-teams", label: "Microsoft Teams", category: "Enterprise" },
  { id: "mattermost", label: "Mattermost", category: "Enterprise" },
  { id: "google-chat", label: "Google Chat", category: "Enterprise" },
  { id: "webex", label: "Webex", category: "Enterprise" },
  { id: "feishu-lark", label: "Feishu/Lark", category: "Enterprise" },
  { id: "zulip", label: "Zulip", category: "Enterprise" },
  // Social
  { id: "line", label: "LINE", category: "Social" },
  { id: "viber", label: "Viber", category: "Social" },
  { id: "facebook-messenger", label: "Facebook Messenger", category: "Social" },
  { id: "mastodon", label: "Mastodon", category: "Social" },
  { id: "bluesky", label: "Bluesky", category: "Social" },
  { id: "reddit", label: "Reddit", category: "Social" },
  { id: "linkedin", label: "LinkedIn", category: "Social" },
  { id: "twitch", label: "Twitch", category: "Social" },
  // Community
  { id: "irc", label: "IRC", category: "Community" },
  { id: "xmpp", label: "XMPP", category: "Community" },
  { id: "guilded", label: "Guilded", category: "Community" },
  { id: "revolt", label: "Revolt", category: "Community" },
  { id: "keybase", label: "Keybase", category: "Community" },
  { id: "discourse", label: "Discourse", category: "Community" },
  { id: "gitter", label: "Gitter", category: "Community" },
  // Privacy
  { id: "threema", label: "Threema", category: "Privacy" },
  { id: "nostr", label: "Nostr", category: "Privacy" },
  { id: "mumble", label: "Mumble", category: "Privacy" },
  { id: "nextcloud-talk", label: "Nextcloud Talk", category: "Privacy" },
  { id: "rocket-chat", label: "Rocket.Chat", category: "Privacy" },
  { id: "ntfy", label: "Ntfy", category: "Privacy" },
  { id: "gotify", label: "Gotify", category: "Privacy" },
  // Workplace
  { id: "pumble", label: "Pumble", category: "Workplace" },
  { id: "flock", label: "Flock", category: "Workplace" },
  { id: "twist", label: "Twist", category: "Workplace" },
  { id: "dingtalk", label: "DingTalk", category: "Workplace" },
  { id: "zalo", label: "Zalo", category: "Workplace" },
  { id: "webhooks", label: "Webhooks", category: "Workplace" },
];

/* ---- Status pill sub-component ---- */

function StatusPill(props: { label: string; value: string; ok: boolean }) {
  return (
    <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3.5 py-2.5">
      <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">{props.label}</div>
      <div class={`text-[13px] font-semibold ${props.ok ? "text-black dark:text-white" : "text-gray-500"}`}>{props.value}</div>
    </div>
  );
}

/* ---- Main ---- */

export default function IdentitiesView(props: IdentitiesViewProps) {
  const [refreshing, setRefreshing] = createSignal(false);

  const [health, setHealth] = createSignal<OpenworkOpenCodeRouterHealthSnapshot | null>(null);
  const [healthError, setHealthError] = createSignal<string | null>(null);

  const [telegramIdentities, setTelegramIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [telegramIdentitiesError, setTelegramIdentitiesError] = createSignal<string | null>(null);

  const [slackIdentities, setSlackIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [slackIdentitiesError, setSlackIdentitiesError] = createSignal<string | null>(null);
  const [whatsappIdentities, setWhatsAppIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [whatsappIdentitiesError, setWhatsAppIdentitiesError] = createSignal<string | null>(null);
  const [discordIdentities, setDiscordIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [discordIdentitiesError, setDiscordIdentitiesError] = createSignal<string | null>(null);
  const [matrixIdentities, setMatrixIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [matrixIdentitiesError, setMatrixIdentitiesError] = createSignal<string | null>(null);
  const [emailIdentities, setEmailIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [emailIdentitiesError, setEmailIdentitiesError] = createSignal<string | null>(null);
  const [webhooksIdentities, setWebhooksIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [webhooksIdentitiesError, setWebhooksIdentitiesError] = createSignal<string | null>(null);
  const [signalIdentities, setSignalIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [signalIdentitiesError, setSignalIdentitiesError] = createSignal<string | null>(null);
  const [teamsIdentities, setTeamsIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [teamsIdentitiesError, setTeamsIdentitiesError] = createSignal<string | null>(null);
  const [mattermostIdentities, setMattermostIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [mattermostIdentitiesError, setMattermostIdentitiesError] = createSignal<string | null>(null);
  const [googleChatIdentities, setGoogleChatIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [googleChatIdentitiesError, setGoogleChatIdentitiesError] = createSignal<string | null>(null);
  const [webexIdentities, setWebexIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [webexIdentitiesError, setWebexIdentitiesError] = createSignal<string | null>(null);
  const [feishuIdentities, setFeishuIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [feishuIdentitiesError, setFeishuIdentitiesError] = createSignal<string | null>(null);
  const [zulipIdentities, setZulipIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [zulipIdentitiesError, setZulipIdentitiesError] = createSignal<string | null>(null);
  const [lineIdentities, setLineIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [lineIdentitiesError, setLineIdentitiesError] = createSignal<string | null>(null);
  const [viberIdentities, setViberIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [viberIdentitiesError, setViberIdentitiesError] = createSignal<string | null>(null);
  const [facebookIdentities, setFacebookIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [facebookIdentitiesError, setFacebookIdentitiesError] = createSignal<string | null>(null);
  const [mastodonIdentities, setMastodonIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [mastodonIdentitiesError, setMastodonIdentitiesError] = createSignal<string | null>(null);
  const [blueskyIdentities, setBlueskyIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [blueskyIdentitiesError, setBlueskyIdentitiesError] = createSignal<string | null>(null);
  const [redditIdentities, setRedditIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [redditIdentitiesError, setRedditIdentitiesError] = createSignal<string | null>(null);
  const [linkedinIdentities, setLinkedInIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [linkedinIdentitiesError, setLinkedInIdentitiesError] = createSignal<string | null>(null);
  const [twitchIdentities, setTwitchIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [twitchIdentitiesError, setTwitchIdentitiesError] = createSignal<string | null>(null);
  const [ircIdentities, setIrcIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [ircIdentitiesError, setIrcIdentitiesError] = createSignal<string | null>(null);
  const [xmppIdentities, setXmppIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [xmppIdentitiesError, setXmppIdentitiesError] = createSignal<string | null>(null);
  const [guildedIdentities, setGuildedIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [guildedIdentitiesError, setGuildedIdentitiesError] = createSignal<string | null>(null);
  const [revoltIdentities, setRevoltIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [revoltIdentitiesError, setRevoltIdentitiesError] = createSignal<string | null>(null);
  const [keybaseIdentities, setKeybaseIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [keybaseIdentitiesError, setKeybaseIdentitiesError] = createSignal<string | null>(null);
  const [discourseIdentities, setDiscourseIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [discourseIdentitiesError, setDiscourseIdentitiesError] = createSignal<string | null>(null);
  const [gitterIdentities, setGitterIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [gitterIdentitiesError, setGitterIdentitiesError] = createSignal<string | null>(null);
  const [threemaIdentities, setThreemaIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [threemaIdentitiesError, setThreemaIdentitiesError] = createSignal<string | null>(null);
  const [nostrIdentities, setNostrIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [nostrIdentitiesError, setNostrIdentitiesError] = createSignal<string | null>(null);
  const [mumbleIdentities, setMumbleIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [mumbleIdentitiesError, setMumbleIdentitiesError] = createSignal<string | null>(null);
  const [nextcloudTalkIdentities, setNextcloudTalkIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [nextcloudTalkIdentitiesError, setNextcloudTalkIdentitiesError] = createSignal<string | null>(null);
  const [rocketChatIdentities, setRocketChatIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [rocketChatIdentitiesError, setRocketChatIdentitiesError] = createSignal<string | null>(null);
  const [ntfyIdentities, setNtfyIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [ntfyIdentitiesError, setNtfyIdentitiesError] = createSignal<string | null>(null);
  const [gotifyIdentities, setGotifyIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [gotifyIdentitiesError, setGotifyIdentitiesError] = createSignal<string | null>(null);
  const [pumbleIdentities, setPumbleIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [pumbleIdentitiesError, setPumbleIdentitiesError] = createSignal<string | null>(null);
  const [flockIdentities, setFlockIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [flockIdentitiesError, setFlockIdentitiesError] = createSignal<string | null>(null);
  const [twistIdentities, setTwistIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [twistIdentitiesError, setTwistIdentitiesError] = createSignal<string | null>(null);
  const [dingtalkIdentities, setDingTalkIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [dingtalkIdentitiesError, setDingTalkIdentitiesError] = createSignal<string | null>(null);
  const [zaloIdentities, setZaloIdentities] = createSignal<OpenworkOpenCodeRouterIdentityItem[]>([]);
  const [zaloIdentitiesError, setZaloIdentitiesError] = createSignal<string | null>(null);

  const [telegramToken, setTelegramToken] = createSignal("");
  const [telegramEnabled, setTelegramEnabled] = createSignal(true);
  const [telegramSaving, setTelegramSaving] = createSignal(false);
  const [telegramStatus, setTelegramStatus] = createSignal<string | null>(null);
  const [telegramError, setTelegramError] = createSignal<string | null>(null);
  const [telegramBotUsername, setTelegramBotUsername] = createSignal<string | null>(null);
  const [telegramPairingCode, setTelegramPairingCode] = createSignal<string | null>(null);

  const [slackBotToken, setSlackBotToken] = createSignal("");
  const [slackAppToken, setSlackAppToken] = createSignal("");
  const [slackEnabled, setSlackEnabled] = createSignal(true);
  const [slackSaving, setSlackSaving] = createSignal(false);
  const [slackStatus, setSlackStatus] = createSignal<string | null>(null);
  const [slackError, setSlackError] = createSignal<string | null>(null);
  const [whatsappEnabled, setWhatsAppEnabled] = createSignal(true);
  const [whatsappSaving, setWhatsAppSaving] = createSignal(false);
  const [whatsappStatus, setWhatsAppStatus] = createSignal<string | null>(null);
  const [whatsappError, setWhatsAppError] = createSignal<string | null>(null);
  const [discordToken, setDiscordToken] = createSignal("");
  const [discordEnabled, setDiscordEnabled] = createSignal(true);
  const [discordSaving, setDiscordSaving] = createSignal(false);
  const [discordStatus, setDiscordStatus] = createSignal<string | null>(null);
  const [discordError, setDiscordError] = createSignal<string | null>(null);
  const [matrixHomeserverUrl, setMatrixHomeserverUrl] = createSignal("");
  const [matrixAccessToken, setMatrixAccessToken] = createSignal("");
  const [matrixUserId, setMatrixUserId] = createSignal("");
  const [matrixEnabled, setMatrixEnabled] = createSignal(true);
  const [matrixSaving, setMatrixSaving] = createSignal(false);
  const [matrixStatus, setMatrixStatus] = createSignal<string | null>(null);
  const [matrixError, setMatrixError] = createSignal<string | null>(null);
  const [emailSmtpHost, setEmailSmtpHost] = createSignal("");
  const [emailSmtpPort, setEmailSmtpPort] = createSignal("587");
  const [emailSmtpSecure, setEmailSmtpSecure] = createSignal(false);
  const [emailSmtpUser, setEmailSmtpUser] = createSignal("");
  const [emailSmtpPass, setEmailSmtpPass] = createSignal("");
  const [emailFromAddress, setEmailFromAddress] = createSignal("");
  const [emailImapHost, setEmailImapHost] = createSignal("");
  const [emailImapPort, setEmailImapPort] = createSignal("993");
  const [emailImapSecure, setEmailImapSecure] = createSignal(true);
  const [emailImapUser, setEmailImapUser] = createSignal("");
  const [emailImapPass, setEmailImapPass] = createSignal("");
  const [emailEnabled, setEmailEnabled] = createSignal(true);
  const [emailSaving, setEmailSaving] = createSignal(false);
  const [emailStatus, setEmailStatus] = createSignal<string | null>(null);
  const [emailError, setEmailError] = createSignal<string | null>(null);
  const [webhooksEndpointUrl, setWebhooksEndpointUrl] = createSignal("");
  const [webhooksAuthHeader, setWebhooksAuthHeader] = createSignal("");
  const [webhooksEnabled, setWebhooksEnabled] = createSignal(true);
  const [webhooksSaving, setWebhooksSaving] = createSignal(false);
  const [webhooksStatus, setWebhooksStatus] = createSignal<string | null>(null);
  const [webhooksError, setWebhooksError] = createSignal<string | null>(null);
  const [signalEndpointUrl, setSignalEndpointUrl] = createSignal("");
  const [signalNumber, setSignalNumber] = createSignal("");
  const [signalAuthToken, setSignalAuthToken] = createSignal("");
  const [signalEnabled, setSignalEnabled] = createSignal(true);
  const [signalSaving, setSignalSaving] = createSignal(false);
  const [signalStatus, setSignalStatus] = createSignal<string | null>(null);
  const [signalError, setSignalError] = createSignal<string | null>(null);
  const [teamsWebhookUrl, setTeamsWebhookUrl] = createSignal("");
  const [teamsEnabled, setTeamsEnabled] = createSignal(true);
  const [teamsSaving, setTeamsSaving] = createSignal(false);
  const [teamsStatus, setTeamsStatus] = createSignal<string | null>(null);
  const [teamsError, setTeamsError] = createSignal<string | null>(null);
  const [mattermostWebhookUrl, setMattermostWebhookUrl] = createSignal("");
  const [mattermostEnabled, setMattermostEnabled] = createSignal(true);
  const [mattermostSaving, setMattermostSaving] = createSignal(false);
  const [mattermostStatus, setMattermostStatus] = createSignal<string | null>(null);
  const [mattermostError, setMattermostError] = createSignal<string | null>(null);
  const [googleChatWebhookUrl, setGoogleChatWebhookUrl] = createSignal("");
  const [googleChatEnabled, setGoogleChatEnabled] = createSignal(true);
  const [googleChatSaving, setGoogleChatSaving] = createSignal(false);
  const [googleChatStatus, setGoogleChatStatus] = createSignal<string | null>(null);
  const [googleChatError, setGoogleChatError] = createSignal<string | null>(null);
  const [webexWebhookUrl, setWebexWebhookUrl] = createSignal("");
  const [webexEnabled, setWebexEnabled] = createSignal(true);
  const [webexSaving, setWebexSaving] = createSignal(false);
  const [webexStatus, setWebexStatus] = createSignal<string | null>(null);
  const [webexError, setWebexError] = createSignal<string | null>(null);
  const [feishuWebhookUrl, setFeishuWebhookUrl] = createSignal("");
  const [feishuEnabled, setFeishuEnabled] = createSignal(true);
  const [feishuSaving, setFeishuSaving] = createSignal(false);
  const [feishuStatus, setFeishuStatus] = createSignal<string | null>(null);
  const [feishuError, setFeishuError] = createSignal<string | null>(null);
  const [zulipWebhookUrl, setZulipWebhookUrl] = createSignal("");
  const [zulipEnabled, setZulipEnabled] = createSignal(true);
  const [zulipSaving, setZulipSaving] = createSignal(false);
  const [zulipStatus, setZulipStatus] = createSignal<string | null>(null);
  const [zulipError, setZulipError] = createSignal<string | null>(null);
  const [lineWebhookUrl, setLineWebhookUrl] = createSignal("");
  const [lineEnabled, setLineEnabled] = createSignal(true);
  const [lineSaving, setLineSaving] = createSignal(false);
  const [lineStatus, setLineStatus] = createSignal<string | null>(null);
  const [lineError, setLineError] = createSignal<string | null>(null);
  const [viberWebhookUrl, setViberWebhookUrl] = createSignal("");
  const [viberEnabled, setViberEnabled] = createSignal(true);
  const [viberSaving, setViberSaving] = createSignal(false);
  const [viberStatus, setViberStatus] = createSignal<string | null>(null);
  const [viberError, setViberError] = createSignal<string | null>(null);
  const [facebookWebhookUrl, setFacebookWebhookUrl] = createSignal("");
  const [facebookEnabled, setFacebookEnabled] = createSignal(true);
  const [facebookSaving, setFacebookSaving] = createSignal(false);
  const [facebookStatus, setFacebookStatus] = createSignal<string | null>(null);
  const [facebookError, setFacebookError] = createSignal<string | null>(null);
  const [mastodonWebhookUrl, setMastodonWebhookUrl] = createSignal("");
  const [mastodonEnabled, setMastodonEnabled] = createSignal(true);
  const [mastodonSaving, setMastodonSaving] = createSignal(false);
  const [mastodonStatus, setMastodonStatus] = createSignal<string | null>(null);
  const [mastodonError, setMastodonError] = createSignal<string | null>(null);
  const [blueskyWebhookUrl, setBlueskyWebhookUrl] = createSignal("");
  const [blueskyEnabled, setBlueskyEnabled] = createSignal(true);
  const [blueskySaving, setBlueskySaving] = createSignal(false);
  const [blueskyStatus, setBlueskyStatus] = createSignal<string | null>(null);
  const [blueskyError, setBlueskyError] = createSignal<string | null>(null);
  const [redditWebhookUrl, setRedditWebhookUrl] = createSignal("");
  const [redditEnabled, setRedditEnabled] = createSignal(true);
  const [redditSaving, setRedditSaving] = createSignal(false);
  const [redditStatus, setRedditStatus] = createSignal<string | null>(null);
  const [redditError, setRedditError] = createSignal<string | null>(null);
  const [linkedinWebhookUrl, setLinkedInWebhookUrl] = createSignal("");
  const [linkedinEnabled, setLinkedInEnabled] = createSignal(true);
  const [linkedinSaving, setLinkedInSaving] = createSignal(false);
  const [linkedinStatus, setLinkedInStatus] = createSignal<string | null>(null);
  const [linkedinError, setLinkedInError] = createSignal<string | null>(null);
  const [twitchWebhookUrl, setTwitchWebhookUrl] = createSignal("");
  const [twitchEnabled, setTwitchEnabled] = createSignal(true);
  const [twitchSaving, setTwitchSaving] = createSignal(false);
  const [twitchStatus, setTwitchStatus] = createSignal<string | null>(null);
  const [twitchError, setTwitchError] = createSignal<string | null>(null);
  const [ircWebhookUrl, setIrcWebhookUrl] = createSignal("");
  const [ircEnabled, setIrcEnabled] = createSignal(true);
  const [ircSaving, setIrcSaving] = createSignal(false);
  const [ircStatus, setIrcStatus] = createSignal<string | null>(null);
  const [ircError, setIrcError] = createSignal<string | null>(null);
  const [xmppWebhookUrl, setXmppWebhookUrl] = createSignal("");
  const [xmppEnabled, setXmppEnabled] = createSignal(true);
  const [xmppSaving, setXmppSaving] = createSignal(false);
  const [xmppStatus, setXmppStatus] = createSignal<string | null>(null);
  const [xmppError, setXmppError] = createSignal<string | null>(null);
  const [guildedWebhookUrl, setGuildedWebhookUrl] = createSignal("");
  const [guildedEnabled, setGuildedEnabled] = createSignal(true);
  const [guildedSaving, setGuildedSaving] = createSignal(false);
  const [guildedStatus, setGuildedStatus] = createSignal<string | null>(null);
  const [guildedError, setGuildedError] = createSignal<string | null>(null);
  const [revoltWebhookUrl, setRevoltWebhookUrl] = createSignal("");
  const [revoltEnabled, setRevoltEnabled] = createSignal(true);
  const [revoltSaving, setRevoltSaving] = createSignal(false);
  const [revoltStatus, setRevoltStatus] = createSignal<string | null>(null);
  const [revoltError, setRevoltError] = createSignal<string | null>(null);
  const [keybaseWebhookUrl, setKeybaseWebhookUrl] = createSignal("");
  const [keybaseEnabled, setKeybaseEnabled] = createSignal(true);
  const [keybaseSaving, setKeybaseSaving] = createSignal(false);
  const [keybaseStatus, setKeybaseStatus] = createSignal<string | null>(null);
  const [keybaseError, setKeybaseError] = createSignal<string | null>(null);
  const [discourseWebhookUrl, setDiscourseWebhookUrl] = createSignal("");
  const [discourseEnabled, setDiscourseEnabled] = createSignal(true);
  const [discourseSaving, setDiscourseSaving] = createSignal(false);
  const [discourseStatus, setDiscourseStatus] = createSignal<string | null>(null);
  const [discourseError, setDiscourseError] = createSignal<string | null>(null);
  const [gitterWebhookUrl, setGitterWebhookUrl] = createSignal("");
  const [gitterEnabled, setGitterEnabled] = createSignal(true);
  const [gitterSaving, setGitterSaving] = createSignal(false);
  const [gitterStatus, setGitterStatus] = createSignal<string | null>(null);
  const [gitterError, setGitterError] = createSignal<string | null>(null);
  const [threemaWebhookUrl, setThreemaWebhookUrl] = createSignal("");
  const [threemaEnabled, setThreemaEnabled] = createSignal(true);
  const [threemaSaving, setThreemaSaving] = createSignal(false);
  const [threemaStatus, setThreemaStatus] = createSignal<string | null>(null);
  const [threemaError, setThreemaError] = createSignal<string | null>(null);
  const [nostrWebhookUrl, setNostrWebhookUrl] = createSignal("");
  const [nostrEnabled, setNostrEnabled] = createSignal(true);
  const [nostrSaving, setNostrSaving] = createSignal(false);
  const [nostrStatus, setNostrStatus] = createSignal<string | null>(null);
  const [nostrError, setNostrError] = createSignal<string | null>(null);
  const [mumbleWebhookUrl, setMumbleWebhookUrl] = createSignal("");
  const [mumbleEnabled, setMumbleEnabled] = createSignal(true);
  const [mumbleSaving, setMumbleSaving] = createSignal(false);
  const [mumbleStatus, setMumbleStatus] = createSignal<string | null>(null);
  const [mumbleError, setMumbleError] = createSignal<string | null>(null);
  const [nextcloudTalkWebhookUrl, setNextcloudTalkWebhookUrl] = createSignal("");
  const [nextcloudTalkEnabled, setNextcloudTalkEnabled] = createSignal(true);
  const [nextcloudTalkSaving, setNextcloudTalkSaving] = createSignal(false);
  const [nextcloudTalkStatus, setNextcloudTalkStatus] = createSignal<string | null>(null);
  const [nextcloudTalkError, setNextcloudTalkError] = createSignal<string | null>(null);
  const [rocketChatWebhookUrl, setRocketChatWebhookUrl] = createSignal("");
  const [rocketChatEnabled, setRocketChatEnabled] = createSignal(true);
  const [rocketChatSaving, setRocketChatSaving] = createSignal(false);
  const [rocketChatStatus, setRocketChatStatus] = createSignal<string | null>(null);
  const [rocketChatError, setRocketChatError] = createSignal<string | null>(null);
  const [ntfyWebhookUrl, setNtfyWebhookUrl] = createSignal("");
  const [ntfyEnabled, setNtfyEnabled] = createSignal(true);
  const [ntfySaving, setNtfySaving] = createSignal(false);
  const [ntfyStatus, setNtfyStatus] = createSignal<string | null>(null);
  const [ntfyError, setNtfyError] = createSignal<string | null>(null);
  const [gotifyWebhookUrl, setGotifyWebhookUrl] = createSignal("");
  const [gotifyEnabled, setGotifyEnabled] = createSignal(true);
  const [gotifySaving, setGotifySaving] = createSignal(false);
  const [gotifyStatus, setGotifyStatus] = createSignal<string | null>(null);
  const [gotifyError, setGotifyError] = createSignal<string | null>(null);
  const [pumbleWebhookUrl, setPumbleWebhookUrl] = createSignal("");
  const [pumbleEnabled, setPumbleEnabled] = createSignal(true);
  const [pumbleSaving, setPumbleSaving] = createSignal(false);
  const [pumbleStatus, setPumbleStatus] = createSignal<string | null>(null);
  const [pumbleError, setPumbleError] = createSignal<string | null>(null);
  const [flockWebhookUrl, setFlockWebhookUrl] = createSignal("");
  const [flockEnabled, setFlockEnabled] = createSignal(true);
  const [flockSaving, setFlockSaving] = createSignal(false);
  const [flockStatus, setFlockStatus] = createSignal<string | null>(null);
  const [flockError, setFlockError] = createSignal<string | null>(null);
  const [twistWebhookUrl, setTwistWebhookUrl] = createSignal("");
  const [twistEnabled, setTwistEnabled] = createSignal(true);
  const [twistSaving, setTwistSaving] = createSignal(false);
  const [twistStatus, setTwistStatus] = createSignal<string | null>(null);
  const [twistError, setTwistError] = createSignal<string | null>(null);
  const [dingtalkWebhookUrl, setDingTalkWebhookUrl] = createSignal("");
  const [dingtalkEnabled, setDingTalkEnabled] = createSignal(true);
  const [dingtalkSaving, setDingTalkSaving] = createSignal(false);
  const [dingtalkStatus, setDingTalkStatus] = createSignal<string | null>(null);
  const [dingtalkError, setDingTalkError] = createSignal<string | null>(null);
  const [zaloWebhookUrl, setZaloWebhookUrl] = createSignal("");
  const [zaloEnabled, setZaloEnabled] = createSignal(true);
  const [zaloSaving, setZaloSaving] = createSignal(false);
  const [zaloStatus, setZaloStatus] = createSignal<string | null>(null);
  const [zaloError, setZaloError] = createSignal<string | null>(null);

  const [expandedChannel, setExpandedChannel] = createSignal<string | null>("whatsapp");
  const [activeTab, setActiveTab] = createSignal<"general" | "advanced">("general");

  const [agentLoading, setAgentLoading] = createSignal(false);
  const [agentSaving, setAgentSaving] = createSignal(false);
  const [agentExists, setAgentExists] = createSignal(false);
  const [agentContent, setAgentContent] = createSignal("");
  const [agentDraft, setAgentDraft] = createSignal("");
  const [agentBaseUpdatedAt, setAgentBaseUpdatedAt] = createSignal<number | null>(null);
  const [agentStatus, setAgentStatus] = createSignal<string | null>(null);
  const [agentError, setAgentError] = createSignal<string | null>(null);

  const [sendChannel, setSendChannel] = createSignal<"telegram" | "whatsapp" | "discord" | "matrix" | "email" | "webhooks" | "signal" | "teams" | "mattermost" | "googlechat" | "webex" | "feishu" | "zulip" | "line" | "viber" | "facebook" | "mastodon" | "bluesky" | "reddit" | "linkedin" | "twitch" | "irc" | "xmpp" | "guilded" | "revolt" | "keybase" | "discourse" | "gitter" | "threema" | "nostr" | "mumble" | "nextcloudtalk" | "rocketchat" | "ntfy" | "gotify" | "pumble" | "flock" | "twist" | "dingtalk" | "zalo" | "slack">("telegram");
  const [sendDirectory, setSendDirectory] = createSignal("");
  const [sendPeerId, setSendPeerId] = createSignal("");
  const [sendAutoBind, setSendAutoBind] = createSignal(true);
  const [sendText, setSendText] = createSignal("");
  const [sendBusy, setSendBusy] = createSignal(false);
  const [sendStatus, setSendStatus] = createSignal<string | null>(null);
  const [sendError, setSendError] = createSignal<string | null>(null);
  const [sendResult, setSendResult] = createSignal<OpenworkOpenCodeRouterSendResult | null>(null);

  const [reconnectStatus, setReconnectStatus] = createSignal<string | null>(null);
  const [reconnectError, setReconnectError] = createSignal<string | null>(null);
  const [adapterSearch, setAdapterSearch] = createSignal("");
  const [adapterCategoryFilter, setAdapterCategoryFilter] = createSignal<AdapterCategory | "All">("All");
  const [adapterStatusFilter, setAdapterStatusFilter] = createSignal<"all" | "implemented" | "connected" | "upcoming">("all");
  const [catalogStatus, setCatalogStatus] = createSignal<string | null>(null);

  const workspaceId = createMemo(() => {
    const explicitId = props.openworkServerWorkspaceId?.trim() ?? "";
    if (explicitId) return explicitId;
    return parseOpenworkWorkspaceIdFromUrl(props.openworkServerUrl) ?? "";
  });

  const scopedOpenworkBaseUrl = createMemo(() => {
    const baseUrl = props.openworkServerUrl.trim();
    if (!baseUrl) return "";
    return buildOpenworkWorkspaceBaseUrl(baseUrl, workspaceId()) ?? baseUrl;
  });

  const openworkServerClient = createMemo(() => props.openworkServerClient);

  const serverReady = createMemo(() => (props.openworkServerStatus === "connected" || props.openworkServerStatus === "limited") && Boolean(openworkServerClient()));
  const scopedWorkspaceReady = createMemo(() => Boolean(workspaceId()));
  const defaultRoutingDirectory = createMemo(() => props.activeWorkspaceRoot.trim() || "Not set");

  let lastResetKey = "";

  const statusLabel = createMemo(() => {
    if (healthError()) return "Unavailable";
    const snapshot = health();
    if (!snapshot) return "Unknown";
    return snapshot.ok ? "Running" : "Offline";
  });

  const isWorkerOnline = createMemo(() => {
    const snapshot = health();
    return snapshot?.ok === true;
  });

  const connectedChannelCount = createMemo(() => {
    let count = 0;
    if (telegramIdentities().some((i) => i.enabled && i.running)) count++;
    if (whatsappIdentities().some((i) => i.enabled && i.running)) count++;
    if (discordIdentities().some((i) => i.enabled && i.running)) count++;
    if (matrixIdentities().some((i) => i.enabled && i.running)) count++;
    if (emailIdentities().some((i) => i.enabled && i.running)) count++;
    if (webhooksIdentities().some((i) => i.enabled && i.running)) count++;
    if (signalIdentities().some((i) => i.enabled && i.running)) count++;
    if (teamsIdentities().some((i) => i.enabled && i.running)) count++;
    if (mattermostIdentities().some((i) => i.enabled && i.running)) count++;
    if (googleChatIdentities().some((i) => i.enabled && i.running)) count++;
    if (webexIdentities().some((i) => i.enabled && i.running)) count++;
    if (feishuIdentities().some((i) => i.enabled && i.running)) count++;
    if (zulipIdentities().some((i) => i.enabled && i.running)) count++;
    if (lineIdentities().some((i) => i.enabled && i.running)) count++;
    if (viberIdentities().some((i) => i.enabled && i.running)) count++;
    if (facebookIdentities().some((i) => i.enabled && i.running)) count++;
    if (mastodonIdentities().some((i) => i.enabled && i.running)) count++;
    if (blueskyIdentities().some((i) => i.enabled && i.running)) count++;
    if (redditIdentities().some((i) => i.enabled && i.running)) count++;
    if (linkedinIdentities().some((i) => i.enabled && i.running)) count++;
    if (twitchIdentities().some((i) => i.enabled && i.running)) count++;
    if (ircIdentities().some((i) => i.enabled && i.running)) count++;
    if (xmppIdentities().some((i) => i.enabled && i.running)) count++;
    if (guildedIdentities().some((i) => i.enabled && i.running)) count++;
    if (revoltIdentities().some((i) => i.enabled && i.running)) count++;
    if (keybaseIdentities().some((i) => i.enabled && i.running)) count++;
    if (discourseIdentities().some((i) => i.enabled && i.running)) count++;
    if (gitterIdentities().some((i) => i.enabled && i.running)) count++;
    if (threemaIdentities().some((i) => i.enabled && i.running)) count++;
    if (nostrIdentities().some((i) => i.enabled && i.running)) count++;
    if (mumbleIdentities().some((i) => i.enabled && i.running)) count++;
    if (nextcloudTalkIdentities().some((i) => i.enabled && i.running)) count++;
    if (rocketChatIdentities().some((i) => i.enabled && i.running)) count++;
    if (ntfyIdentities().some((i) => i.enabled && i.running)) count++;
    if (gotifyIdentities().some((i) => i.enabled && i.running)) count++;
    if (pumbleIdentities().some((i) => i.enabled && i.running)) count++;
    if (flockIdentities().some((i) => i.enabled && i.running)) count++;
    if (twistIdentities().some((i) => i.enabled && i.running)) count++;
    if (dingtalkIdentities().some((i) => i.enabled && i.running)) count++;
    if (zaloIdentities().some((i) => i.enabled && i.running)) count++;
    if (slackIdentities().some((i) => i.enabled && i.running)) count++;
    return count;
  });

  const hasTelegramConnected = createMemo(() => telegramIdentities().some((i) => i.enabled));
  const hasWhatsAppConnected = createMemo(() => whatsappIdentities().some((i) => i.enabled));
  const whatsappConnected = createMemo(() =>
    whatsappIdentities().some((i) => i.connected === true || (i.enabled && i.running && !i.qrCode)),
  );
  const whatsappQrText = createMemo(() => {
    for (const item of whatsappIdentities()) {
      if (typeof item.qrCode === "string" && item.qrCode.trim()) {
        return item.qrCode.trim();
      }
    }
    return null;
  });
  const [whatsappQrDataUrl] = createResource(whatsappQrText, async (qrText) => {
    if (!qrText) return null;
    try {
      return await QRCode.toDataURL(qrText, { width: 280, margin: 1 });
    } catch {
      return null;
    }
  });
  const hasDiscordConnected = createMemo(() => discordIdentities().some((i) => i.enabled));
  const hasMatrixConnected = createMemo(() => matrixIdentities().some((i) => i.enabled));
  const hasEmailConnected = createMemo(() => emailIdentities().some((i) => i.enabled));
  const hasWebhooksConnected = createMemo(() => webhooksIdentities().some((i) => i.enabled));
  const hasSignalConnected = createMemo(() => signalIdentities().some((i) => i.enabled));
  const hasTeamsConnected = createMemo(() => teamsIdentities().some((i) => i.enabled));
  const hasMattermostConnected = createMemo(() => mattermostIdentities().some((i) => i.enabled));
  const hasGoogleChatConnected = createMemo(() => googleChatIdentities().some((i) => i.enabled));
  const hasWebexConnected = createMemo(() => webexIdentities().some((i) => i.enabled));
  const hasFeishuConnected = createMemo(() => feishuIdentities().some((i) => i.enabled));
  const hasZulipConnected = createMemo(() => zulipIdentities().some((i) => i.enabled));
  const hasLineConnected = createMemo(() => lineIdentities().some((i) => i.enabled));
  const hasViberConnected = createMemo(() => viberIdentities().some((i) => i.enabled));
  const hasFacebookConnected = createMemo(() => facebookIdentities().some((i) => i.enabled));
  const hasMastodonConnected = createMemo(() => mastodonIdentities().some((i) => i.enabled));
  const hasBlueskyConnected = createMemo(() => blueskyIdentities().some((i) => i.enabled));
  const hasRedditConnected = createMemo(() => redditIdentities().some((i) => i.enabled));
  const hasLinkedInConnected = createMemo(() => linkedinIdentities().some((i) => i.enabled));
  const hasTwitchConnected = createMemo(() => twitchIdentities().some((i) => i.enabled));
  const hasIrcConnected = createMemo(() => ircIdentities().some((i) => i.enabled));
  const hasXmppConnected = createMemo(() => xmppIdentities().some((i) => i.enabled));
  const hasGuildedConnected = createMemo(() => guildedIdentities().some((i) => i.enabled));
  const hasRevoltConnected = createMemo(() => revoltIdentities().some((i) => i.enabled));
  const hasKeybaseConnected = createMemo(() => keybaseIdentities().some((i) => i.enabled));
  const hasDiscourseConnected = createMemo(() => discourseIdentities().some((i) => i.enabled));
  const hasGitterConnected = createMemo(() => gitterIdentities().some((i) => i.enabled));
  const hasThreemaConnected = createMemo(() => threemaIdentities().some((i) => i.enabled));
  const hasNostrConnected = createMemo(() => nostrIdentities().some((i) => i.enabled));
  const hasMumbleConnected = createMemo(() => mumbleIdentities().some((i) => i.enabled));
  const hasNextcloudTalkConnected = createMemo(() => nextcloudTalkIdentities().some((i) => i.enabled));
  const hasRocketChatConnected = createMemo(() => rocketChatIdentities().some((i) => i.enabled));
  const hasNtfyConnected = createMemo(() => ntfyIdentities().some((i) => i.enabled));
  const hasGotifyConnected = createMemo(() => gotifyIdentities().some((i) => i.enabled));
  const hasPumbleConnected = createMemo(() => pumbleIdentities().some((i) => i.enabled));
  const hasFlockConnected = createMemo(() => flockIdentities().some((i) => i.enabled));
  const hasTwistConnected = createMemo(() => twistIdentities().some((i) => i.enabled));
  const hasDingTalkConnected = createMemo(() => dingtalkIdentities().some((i) => i.enabled));
  const hasZaloConnected = createMemo(() => zaloIdentities().some((i) => i.enabled));
  const hasSlackConnected = createMemo(() => slackIdentities().some((i) => i.enabled));
  const isAdapterImplemented = (adapterId: string) =>
    adapterId === "telegram" || adapterId === "whatsapp" || adapterId === "discord" || adapterId === "matrix" || adapterId === "email" || adapterId === "webhooks" || adapterId === "signal" || adapterId === "teams" || adapterId === "microsoft-teams" || adapterId === "mattermost" || adapterId === "googlechat" || adapterId === "google-chat" || adapterId === "webex" || adapterId === "feishu" || adapterId === "feishu-lark" || adapterId === "zulip" || adapterId === "line" || adapterId === "viber" || adapterId === "facebook" || adapterId === "facebook-messenger" || adapterId === "mastodon" || adapterId === "bluesky" || adapterId === "reddit" || adapterId === "linkedin" || adapterId === "twitch" || adapterId === "irc" || adapterId === "xmpp" || adapterId === "guilded" || adapterId === "revolt" || adapterId === "keybase" || adapterId === "discourse" || adapterId === "gitter" || adapterId === "threema" || adapterId === "nostr" || adapterId === "mumble" || adapterId === "nextcloud-talk" || adapterId === "nextcloudtalk" || adapterId === "rocket-chat" || adapterId === "rocketchat" || adapterId === "ntfy" || adapterId === "gotify" || adapterId === "pumble" || adapterId === "flock" || adapterId === "twist" || adapterId === "dingtalk" || adapterId === "zalo" || adapterId === "slack";
  const isAdapterConnected = (adapterId: string) => {
    if (adapterId === "telegram") return hasTelegramConnected();
    if (adapterId === "whatsapp") return hasWhatsAppConnected();
    if (adapterId === "discord") return hasDiscordConnected();
    if (adapterId === "matrix") return hasMatrixConnected();
    if (adapterId === "email") return hasEmailConnected();
    if (adapterId === "webhooks") return hasWebhooksConnected();
    if (adapterId === "signal") return hasSignalConnected();
    if (adapterId === "teams") return hasTeamsConnected();
    if (adapterId === "microsoft-teams") return hasTeamsConnected();
    if (adapterId === "mattermost") return hasMattermostConnected();
    if (adapterId === "googlechat" || adapterId === "google-chat") return hasGoogleChatConnected();
    if (adapterId === "webex") return hasWebexConnected();
    if (adapterId === "feishu" || adapterId === "feishu-lark") return hasFeishuConnected();
    if (adapterId === "zulip") return hasZulipConnected();
    if (adapterId === "line") return hasLineConnected();
    if (adapterId === "viber") return hasViberConnected();
    if (adapterId === "facebook" || adapterId === "facebook-messenger") return hasFacebookConnected();
    if (adapterId === "mastodon") return hasMastodonConnected();
    if (adapterId === "bluesky") return hasBlueskyConnected();
    if (adapterId === "reddit") return hasRedditConnected();
    if (adapterId === "linkedin") return hasLinkedInConnected();
    if (adapterId === "twitch") return hasTwitchConnected();
    if (adapterId === "irc") return hasIrcConnected();
    if (adapterId === "xmpp") return hasXmppConnected();
    if (adapterId === "guilded") return hasGuildedConnected();
    if (adapterId === "revolt") return hasRevoltConnected();
    if (adapterId === "keybase") return hasKeybaseConnected();
    if (adapterId === "discourse") return hasDiscourseConnected();
    if (adapterId === "gitter") return hasGitterConnected();
    if (adapterId === "threema") return hasThreemaConnected();
    if (adapterId === "nostr") return hasNostrConnected();
    if (adapterId === "mumble") return hasMumbleConnected();
    if (adapterId === "nextcloud-talk" || adapterId === "nextcloudtalk") return hasNextcloudTalkConnected();
    if (adapterId === "rocket-chat" || adapterId === "rocketchat") return hasRocketChatConnected();
    if (adapterId === "ntfy") return hasNtfyConnected();
    if (adapterId === "gotify") return hasGotifyConnected();
    if (adapterId === "pumble") return hasPumbleConnected();
    if (adapterId === "flock") return hasFlockConnected();
    if (adapterId === "twist") return hasTwistConnected();
    if (adapterId === "dingtalk") return hasDingTalkConnected();
    if (adapterId === "zalo") return hasZaloConnected();
    if (adapterId === "slack") return hasSlackConnected();
    return false;
  };
  const resolveSetupAdapterId = (adapterId: string) => {
    if (adapterId === "microsoft-teams") return "teams";
    if (adapterId === "google-chat") return "googlechat";
    if (adapterId === "feishu-lark") return "feishu";
    if (adapterId === "facebook-messenger") return "facebook";
    if (adapterId === "nextcloud-talk") return "nextcloudtalk";
    if (adapterId === "rocket-chat") return "rocketchat";
    return adapterId;
  };
  const openAdapterSetup = (adapterId: string) => {
    const resolved = resolveSetupAdapterId(adapterId);
    if (!isAdapterImplemented(adapterId)) return;
    setActiveTab("general");
    setExpandedChannel(resolved);
    setCatalogStatus(`Opened ${resolved[0]?.toUpperCase()}${resolved.slice(1)} setup.`);
  };
  const filteredCatalogItems = createMemo(() => {
    const search = adapterSearch().trim().toLowerCase();
    const category = adapterCategoryFilter();
    const status = adapterStatusFilter();
    return MESSAGING_ADAPTER_CATALOG.filter((item) => {
      if (category !== "All" && item.category !== category) return false;
      if (search && !item.label.toLowerCase().includes(search)) return false;
      const implemented = isAdapterImplemented(item.id);
      const connected = isAdapterConnected(item.id);
      if (status === "implemented" && !implemented) return false;
      if (status === "connected" && !connected) return false;
      if (status === "upcoming" && implemented) return false;
      return true;
    });
  });
  const catalogItemsForCategory = (category: AdapterCategory) =>
    filteredCatalogItems().filter((item) => item.category === category);
  const handleAdapterCardClick = (adapterId: string) => {
    if (isAdapterImplemented(adapterId)) {
      openAdapterSetup(adapterId);
      return;
    }
    setCatalogStatus("This adapter is listed but not wired yet. Pick it and I can implement backend connection next.");
  };
  const telegramBotLink = createMemo(() => {
    const username = telegramBotUsername();
    if (!username) return null;
    return `https://t.me/${username}`;
  });
  const agentDirty = createMemo(() => agentDraft() !== agentContent());

  const messagesToday = createMemo(() => {
    const activity = health()?.activity;
    if (!activity) return null;
    const inbound = typeof activity.inboundToday === "number" ? activity.inboundToday : 0;
    const outbound = typeof activity.outboundToday === "number" ? activity.outboundToday : 0;
    return inbound + outbound;
  });

  const lastActivityAt = createMemo(() => {
    const ts = health()?.activity?.lastMessageAt;
    return typeof ts === "number" && Number.isFinite(ts) ? ts : null;
  });

  const lastActivityLabel = createMemo(() => {
    const ts = lastActivityAt();
    if (!ts) return "\u2014";
    const elapsedMs = Math.max(0, Date.now() - ts);
    if (elapsedMs < 60_000) return "Just now";
    const minutes = Math.floor(elapsedMs / 60_000);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  });

  const workspaceAgentStatus = createMemo(() => {
    const agent = health()?.agent;
    if (!agent) return null;
    return {
      path: agent.path,
      loaded: agent.loaded,
      selected: agent.selected ?? "",
    };
  });

  const resetAgentState = () => {
    setAgentLoading(false);
    setAgentSaving(false);
    setAgentExists(false);
    setAgentContent("");
    setAgentDraft("");
    setAgentBaseUpdatedAt(null);
    setAgentStatus(null);
    setAgentError(null);
  };

  const loadAgentFile = async () => {
    if (agentLoading()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) {
      resetAgentState();
      setAgentError("Worker scope unavailable.");
      return;
    }
    const client = openworkServerClient();
    if (!client) return;

    setAgentLoading(true);
    setAgentError(null);
    try {
      const result = (await client.readWorkspaceFile(id, OPENCODE_ROUTER_AGENT_FILE_PATH)) as OpenworkWorkspaceFileContent;
      const nextContent = result.content ?? "";
      setAgentExists(true);
      setAgentContent(nextContent);
      setAgentDraft(nextContent);
      setAgentBaseUpdatedAt(typeof result.updatedAt === "number" ? result.updatedAt : null);
    } catch (error) {
      if (error instanceof OpenworkServerError && error.status === 404) {
        setAgentExists(false);
        setAgentContent("");
        setAgentDraft("");
        setAgentBaseUpdatedAt(null);
        return;
      }
      setAgentError(formatRequestError(error));
    } finally {
      setAgentLoading(false);
    }
  };

  const createDefaultAgentFile = async () => {
    if (agentSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;

    setAgentSaving(true);
    setAgentStatus(null);
    setAgentError(null);
    try {
      const result = await client.writeWorkspaceFile(id, {
        path: OPENCODE_ROUTER_AGENT_FILE_PATH,
        content: OPENCODE_ROUTER_AGENT_FILE_TEMPLATE,
      });
      setAgentExists(true);
      setAgentContent(OPENCODE_ROUTER_AGENT_FILE_TEMPLATE);
      setAgentDraft(OPENCODE_ROUTER_AGENT_FILE_TEMPLATE);
      setAgentBaseUpdatedAt(typeof result.updatedAt === "number" ? result.updatedAt : null);
      setAgentStatus("Created default messaging agent file.");
    } catch (error) {
      setAgentError(formatRequestError(error));
    } finally {
      setAgentSaving(false);
    }
  };

  const saveAgentFile = async () => {
    if (agentSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;

    setAgentSaving(true);
    setAgentStatus(null);
    setAgentError(null);
    try {
      const result = await client.writeWorkspaceFile(id, {
        path: OPENCODE_ROUTER_AGENT_FILE_PATH,
        content: agentDraft(),
        baseUpdatedAt: agentBaseUpdatedAt(),
      });
      setAgentExists(true);
      setAgentContent(agentDraft());
      setAgentBaseUpdatedAt(typeof result.updatedAt === "number" ? result.updatedAt : null);
      setAgentStatus("Saved messaging behavior.");
    } catch (error) {
      if (error instanceof OpenworkServerError && error.status === 409) {
        setAgentError("File changed remotely. Reload and save again.");
      } else {
        setAgentError(formatRequestError(error));
      }
    } finally {
      setAgentSaving(false);
    }
  };

  const sendTestMessage = async () => {
    if (sendBusy()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const text = sendText().trim();
    if (!text) return;

    setSendBusy(true);
    setSendStatus(null);
    setSendError(null);
    setSendResult(null);
    try {
      const result = await client.sendOpenCodeRouterMessage(id, {
        channel: sendChannel(),
        text,
        ...(sendDirectory().trim() ? { directory: sendDirectory().trim() } : {}),
        ...(sendPeerId().trim() ? { peerId: sendPeerId().trim() } : {}),
        ...(sendAutoBind() ? { autoBind: true } : {}),
      });
      setSendResult(result);
      const base = `Dispatched ${result.sent}/${result.attempted} messages.`;
      setSendStatus(result.reason?.trim() ? `${base} ${result.reason.trim()}` : base);
    } catch (error) {
      setSendError(formatRequestError(error));
    } finally {
      setSendBusy(false);
    }
  };

  const refreshAll = async (options?: { force?: boolean }) => {
    if (refreshing() && !options?.force) return;
    if (!serverReady()) return;
    const client = openworkServerClient();
    if (!client) return;
    const id = workspaceId();

    setRefreshing(true);
    try {
      setHealthError(null);
      setTelegramIdentitiesError(null);
      setWhatsAppIdentitiesError(null);
      setDiscordIdentitiesError(null);
      setMatrixIdentitiesError(null);
      setEmailIdentitiesError(null);
      setWebhooksIdentitiesError(null);
      setSignalIdentitiesError(null);
      setTeamsIdentitiesError(null);
      setMattermostIdentitiesError(null);
      setGoogleChatIdentitiesError(null);
      setSlackIdentitiesError(null);
      setMumbleIdentitiesError(null);
      setNextcloudTalkIdentitiesError(null);
      setRocketChatIdentitiesError(null);
      setNtfyIdentitiesError(null);
      setGotifyIdentitiesError(null);
      setPumbleIdentitiesError(null);
      setFlockIdentitiesError(null);
      setTwistIdentitiesError(null);
      setDingTalkIdentitiesError(null);
      setZaloIdentitiesError(null);

      if (!id) {
        setHealth(null);
        setTelegramIdentities([]);
        setTelegramBotUsername(null);
        setTelegramPairingCode(null);
        setWhatsAppIdentities([]);
        setDiscordIdentities([]);
        setMatrixIdentities([]);
        setEmailIdentities([]);
        setWebhooksIdentities([]);
        setSignalIdentities([]);
        setTeamsIdentities([]);
        setMattermostIdentities([]);
        setGoogleChatIdentities([]);
        setWebexIdentities([]);
        setFeishuIdentities([]);
        setZulipIdentities([]);
        setLineIdentities([]);
        setViberIdentities([]);
        setFacebookIdentities([]);
        setMastodonIdentities([]);
        setBlueskyIdentities([]);
        setRedditIdentities([]);
        setLinkedInIdentities([]);
        setTwitchIdentities([]);
        setMumbleIdentities([]);
        setNextcloudTalkIdentities([]);
        setRocketChatIdentities([]);
        setNtfyIdentities([]);
        setGotifyIdentities([]);
        setPumbleIdentities([]);
        setFlockIdentities([]);
        setTwistIdentities([]);
        setDingTalkIdentities([]);
        setZaloIdentities([]);
        setSlackIdentities([]);
        setHealthError("Worker scope unavailable. Reconnect using a worker URL or switch to a known worker.");
        setTelegramIdentitiesError("Worker scope unavailable.");
        setWhatsAppIdentitiesError("Worker scope unavailable.");
        setDiscordIdentitiesError("Worker scope unavailable.");
        setMatrixIdentitiesError("Worker scope unavailable.");
        setEmailIdentitiesError("Worker scope unavailable.");
        setWebhooksIdentitiesError("Worker scope unavailable.");
        setSignalIdentitiesError("Worker scope unavailable.");
        setTeamsIdentitiesError("Worker scope unavailable.");
        setMattermostIdentitiesError("Worker scope unavailable.");
        setGoogleChatIdentitiesError("Worker scope unavailable.");
        setWebexIdentitiesError("Worker scope unavailable.");
        setFeishuIdentitiesError("Worker scope unavailable.");
        setZulipIdentitiesError("Worker scope unavailable.");
        setLineIdentitiesError("Worker scope unavailable.");
        setViberIdentitiesError("Worker scope unavailable.");
        setFacebookIdentitiesError("Worker scope unavailable.");
        setMastodonIdentitiesError("Worker scope unavailable.");
        setBlueskyIdentitiesError("Worker scope unavailable.");
        setRedditIdentitiesError("Worker scope unavailable.");
        setLinkedInIdentitiesError("Worker scope unavailable.");
        setTwitchIdentitiesError("Worker scope unavailable.");
        setIrcIdentitiesError("Worker scope unavailable.");
        setXmppIdentitiesError("Worker scope unavailable.");
        setGuildedIdentitiesError("Worker scope unavailable.");
        setRevoltIdentitiesError("Worker scope unavailable.");
        setKeybaseIdentitiesError("Worker scope unavailable.");
        setDiscourseIdentitiesError("Worker scope unavailable.");
        setGitterIdentitiesError("Worker scope unavailable.");
        setThreemaIdentitiesError("Worker scope unavailable.");
        setNostrIdentitiesError("Worker scope unavailable.");
        setMumbleIdentitiesError("Worker scope unavailable.");
        setNextcloudTalkIdentitiesError("Worker scope unavailable.");
        setRocketChatIdentitiesError("Worker scope unavailable.");
        setNtfyIdentitiesError("Worker scope unavailable.");
        setGotifyIdentitiesError("Worker scope unavailable.");
        setPumbleIdentitiesError("Worker scope unavailable.");
        setFlockIdentitiesError("Worker scope unavailable.");
        setTwistIdentitiesError("Worker scope unavailable.");
        setDingTalkIdentitiesError("Worker scope unavailable.");
        setZaloIdentitiesError("Worker scope unavailable.");
        setSlackIdentitiesError("Worker scope unavailable.");
        resetAgentState();
        setSendStatus(null);
        setSendError(null);
        setSendResult(null);
        return;
      }

      const [healthRes, tgRes, whatsappRes, discordRes, matrixRes, emailRes, webhooksRes, signalRes, teamsRes, mattermostRes, googleChatRes, webexRes, feishuRes, zulipRes, lineRes, viberRes, facebookRes, mastodonRes, blueskyRes, redditRes, linkedinRes, twitchRes, ircRes, xmppRes, guildedRes, revoltRes, keybaseRes, discourseRes, gitterRes, threemaRes, nostrRes, mumbleRes, nextcloudTalkRes, rocketChatRes, ntfyRes, gotifyRes, pumbleRes, flockRes, twistRes, dingtalkRes, zaloRes, slackRes, telegramInfo] = await Promise.all([
        client.opencodeRouterHealth(),
        client.getOpenCodeRouterTelegramIdentities(id),
        client.getOpenCodeRouterWhatsAppIdentities(id),
        client.getOpenCodeRouterDiscordIdentities(id),
        client.getOpenCodeRouterMatrixIdentities(id),
        client.getOpenCodeRouterEmailIdentities(id),
        client.getOpenCodeRouterWebhooksIdentities(id),
        client.getOpenCodeRouterSignalIdentities(id),
        client.getOpenCodeRouterTeamsIdentities(id),
        client.getOpenCodeRouterMattermostIdentities(id),
        client.getOpenCodeRouterGoogleChatIdentities(id),
        client.getOpenCodeRouterWebexIdentities(id),
        client.getOpenCodeRouterFeishuIdentities(id),
        client.getOpenCodeRouterZulipIdentities(id),
        client.getOpenCodeRouterLineIdentities(id),
        client.getOpenCodeRouterViberIdentities(id),
        client.getOpenCodeRouterFacebookIdentities(id),
        client.getOpenCodeRouterMastodonIdentities(id),
        client.getOpenCodeRouterBlueskyIdentities(id),
        client.getOpenCodeRouterRedditIdentities(id),
        client.getOpenCodeRouterLinkedInIdentities(id),
        client.getOpenCodeRouterTwitchIdentities(id),
        client.getOpenCodeRouterIrcIdentities(id),
        client.getOpenCodeRouterXmppIdentities(id),
        client.getOpenCodeRouterGuildedIdentities(id),
        client.getOpenCodeRouterRevoltIdentities(id),
        client.getOpenCodeRouterKeybaseIdentities(id),
        client.getOpenCodeRouterDiscourseIdentities(id),
        client.getOpenCodeRouterGitterIdentities(id),
        client.getOpenCodeRouterThreemaIdentities(id),
        client.getOpenCodeRouterNostrIdentities(id),
        client.getOpenCodeRouterMumbleIdentities(id),
        client.getOpenCodeRouterNextcloudTalkIdentities(id),
        client.getOpenCodeRouterRocketChatIdentities(id),
        client.getOpenCodeRouterNtfyIdentities(id),
        client.getOpenCodeRouterGotifyIdentities(id),
        client.getOpenCodeRouterPumbleIdentities(id),
        client.getOpenCodeRouterFlockIdentities(id),
        client.getOpenCodeRouterTwistIdentities(id),
        client.getOpenCodeRouterDingTalkIdentities(id),
        client.getOpenCodeRouterZaloIdentities(id),
        client.getOpenCodeRouterSlackIdentities(id),
        client.getOpenCodeRouterTelegram(id).catch(() => null),
      ]);

      setTelegramBotUsername(getTelegramUsernameFromResult(telegramInfo));

      if (isOpenCodeRouterSnapshot(healthRes.json)) {
        setHealth(healthRes.json);
      } else {
        setHealth(null);
        if (!healthRes.ok) {
          const message =
            (healthRes.json && typeof (healthRes.json as any).message === "string")
              ? String((healthRes.json as any).message)
              : `OpenCodeRouter health unavailable (${healthRes.status})`;
          setHealthError(message);
        }
      }

      if (isOpenCodeRouterIdentities(tgRes)) {
        setTelegramIdentities(tgRes.items ?? []);
        if (!tgRes.items?.length) {
          setTelegramPairingCode(null);
        }
      } else {
        setTelegramIdentities([]);
        setTelegramPairingCode(null);
        setTelegramIdentitiesError("Telegram identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(slackRes)) {
        setSlackIdentities(slackRes.items ?? []);
      } else {
        setSlackIdentities([]);
        setSlackIdentitiesError("Slack identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(whatsappRes)) {
        setWhatsAppIdentities(whatsappRes.items ?? []);
      } else {
        setWhatsAppIdentities([]);
        setWhatsAppIdentitiesError("WhatsApp identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(discordRes)) {
        setDiscordIdentities(discordRes.items ?? []);
      } else {
        setDiscordIdentities([]);
        setDiscordIdentitiesError("Discord identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(matrixRes)) {
        setMatrixIdentities(matrixRes.items ?? []);
      } else {
        setMatrixIdentities([]);
        setMatrixIdentitiesError("Matrix identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(emailRes)) {
        setEmailIdentities(emailRes.items ?? []);
      } else {
        setEmailIdentities([]);
        setEmailIdentitiesError("Email identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(webhooksRes)) {
        setWebhooksIdentities(webhooksRes.items ?? []);
      } else {
        setWebhooksIdentities([]);
        setWebhooksIdentitiesError("Webhooks identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(signalRes)) {
        setSignalIdentities(signalRes.items ?? []);
      } else {
        setSignalIdentities([]);
        setSignalIdentitiesError("Signal identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(teamsRes)) {
        setTeamsIdentities(teamsRes.items ?? []);
      } else {
        setTeamsIdentities([]);
        setTeamsIdentitiesError("Teams identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(mattermostRes)) {
        setMattermostIdentities(mattermostRes.items ?? []);
      } else {
        setMattermostIdentities([]);
        setMattermostIdentitiesError("Mattermost identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(googleChatRes)) {
        setGoogleChatIdentities(googleChatRes.items ?? []);
      } else {
        setGoogleChatIdentities([]);
        setGoogleChatIdentitiesError("Google Chat identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(webexRes)) {
        setWebexIdentities(webexRes.items ?? []);
      } else {
        setWebexIdentities([]);
        setWebexIdentitiesError("Webex identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(feishuRes)) {
        setFeishuIdentities(feishuRes.items ?? []);
      } else {
        setFeishuIdentities([]);
        setFeishuIdentitiesError("Feishu identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(zulipRes)) {
        setZulipIdentities(zulipRes.items ?? []);
      } else {
        setZulipIdentities([]);
        setZulipIdentitiesError("Zulip identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(lineRes)) {
        setLineIdentities(lineRes.items ?? []);
      } else {
        setLineIdentities([]);
        setLineIdentitiesError("LINE identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(viberRes)) {
        setViberIdentities(viberRes.items ?? []);
      } else {
        setViberIdentities([]);
        setViberIdentitiesError("Viber identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(facebookRes)) {
        setFacebookIdentities(facebookRes.items ?? []);
      } else {
        setFacebookIdentities([]);
        setFacebookIdentitiesError("Facebook identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(mastodonRes)) {
        setMastodonIdentities(mastodonRes.items ?? []);
      } else {
        setMastodonIdentities([]);
        setMastodonIdentitiesError("Mastodon identities unavailable.");
      }

      if (isOpenCodeRouterIdentities(blueskyRes)) {
        setBlueskyIdentities(blueskyRes.items ?? []);
      } else {
        setBlueskyIdentities([]);
        setBlueskyIdentitiesError("Bluesky identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(redditRes)) {
        setRedditIdentities(redditRes.items ?? []);
      } else {
        setRedditIdentities([]);
        setRedditIdentitiesError("Reddit identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(linkedinRes)) {
        setLinkedInIdentities(linkedinRes.items ?? []);
      } else {
        setLinkedInIdentities([]);
        setLinkedInIdentitiesError("LinkedIn identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(twitchRes)) {
        setTwitchIdentities(twitchRes.items ?? []);
      } else {
        setTwitchIdentities([]);
        setTwitchIdentitiesError("Twitch identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(ircRes)) {
        setIrcIdentities(ircRes.items ?? []);
      } else {
        setIrcIdentities([]);
        setIrcIdentitiesError("IRC identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(xmppRes)) {
        setXmppIdentities(xmppRes.items ?? []);
      } else {
        setXmppIdentities([]);
        setXmppIdentitiesError("XMPP identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(guildedRes)) {
        setGuildedIdentities(guildedRes.items ?? []);
      } else {
        setGuildedIdentities([]);
        setGuildedIdentitiesError("Guilded identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(revoltRes)) {
        setRevoltIdentities(revoltRes.items ?? []);
      } else {
        setRevoltIdentities([]);
        setRevoltIdentitiesError("Revolt identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(keybaseRes)) {
        setKeybaseIdentities(keybaseRes.items ?? []);
      } else {
        setKeybaseIdentities([]);
        setKeybaseIdentitiesError("Keybase identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(discourseRes)) {
        setDiscourseIdentities(discourseRes.items ?? []);
      } else {
        setDiscourseIdentities([]);
        setDiscourseIdentitiesError("Discourse identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(gitterRes)) {
        setGitterIdentities(gitterRes.items ?? []);
      } else {
        setGitterIdentities([]);
        setGitterIdentitiesError("Gitter identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(threemaRes)) {
        setThreemaIdentities(threemaRes.items ?? []);
      } else {
        setThreemaIdentities([]);
        setThreemaIdentitiesError("Threema identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(nostrRes)) {
        setNostrIdentities(nostrRes.items ?? []);
      } else {
        setNostrIdentities([]);
        setNostrIdentitiesError("Nostr identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(mumbleRes)) {
        setMumbleIdentities(mumbleRes.items ?? []);
      } else {
        setMumbleIdentities([]);
        setMumbleIdentitiesError("Mumble identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(nextcloudTalkRes)) {
        setNextcloudTalkIdentities(nextcloudTalkRes.items ?? []);
      } else {
        setNextcloudTalkIdentities([]);
        setNextcloudTalkIdentitiesError("Nextcloud Talk identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(rocketChatRes)) {
        setRocketChatIdentities(rocketChatRes.items ?? []);
      } else {
        setRocketChatIdentities([]);
        setRocketChatIdentitiesError("Rocket.Chat identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(ntfyRes)) {
        setNtfyIdentities(ntfyRes.items ?? []);
      } else {
        setNtfyIdentities([]);
        setNtfyIdentitiesError("Ntfy identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(gotifyRes)) {
        setGotifyIdentities(gotifyRes.items ?? []);
      } else {
        setGotifyIdentities([]);
        setGotifyIdentitiesError("Gotify identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(pumbleRes)) {
        setPumbleIdentities(pumbleRes.items ?? []);
      } else {
        setPumbleIdentities([]);
        setPumbleIdentitiesError("Pumble identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(flockRes)) {
        setFlockIdentities(flockRes.items ?? []);
      } else {
        setFlockIdentities([]);
        setFlockIdentitiesError("Flock identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(twistRes)) {
        setTwistIdentities(twistRes.items ?? []);
      } else {
        setTwistIdentities([]);
        setTwistIdentitiesError("Twist identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(dingtalkRes)) {
        setDingTalkIdentities(dingtalkRes.items ?? []);
      } else {
        setDingTalkIdentities([]);
        setDingTalkIdentitiesError("DingTalk identities unavailable.");
      }
      if (isOpenCodeRouterIdentities(zaloRes)) {
        setZaloIdentities(zaloRes.items ?? []);
      } else {
        setZaloIdentities([]);
        setZaloIdentitiesError("Zalo identities unavailable.");
      }

      if (!agentDirty() && !agentSaving()) {
        void loadAgentFile();
      }
    } catch (error) {
      const message = formatRequestError(error);
      setHealth(null);
      setTelegramIdentities([]);
      setTelegramBotUsername(null);
      setWhatsAppIdentities([]);
      setDiscordIdentities([]);
      setMatrixIdentities([]);
      setEmailIdentities([]);
      setWebhooksIdentities([]);
      setSignalIdentities([]);
      setTeamsIdentities([]);
      setMattermostIdentities([]);
      setGoogleChatIdentities([]);
      setWebexIdentities([]);
      setFeishuIdentities([]);
      setZulipIdentities([]);
      setLineIdentities([]);
      setViberIdentities([]);
      setFacebookIdentities([]);
      setMastodonIdentities([]);
      setBlueskyIdentities([]);
      setRedditIdentities([]);
      setLinkedInIdentities([]);
      setTwitchIdentities([]);
      setIrcIdentities([]);
      setXmppIdentities([]);
      setGuildedIdentities([]);
      setRevoltIdentities([]);
      setKeybaseIdentities([]);
      setDiscourseIdentities([]);
      setGitterIdentities([]);
      setThreemaIdentities([]);
      setNostrIdentities([]);
      setMumbleIdentities([]);
      setNextcloudTalkIdentities([]);
      setRocketChatIdentities([]);
      setNtfyIdentities([]);
      setGotifyIdentities([]);
      setPumbleIdentities([]);
      setFlockIdentities([]);
      setTwistIdentities([]);
      setDingTalkIdentities([]);
      setZaloIdentities([]);
      setSlackIdentities([]);
      setHealthError(message);
      setTelegramIdentitiesError(message);
      setWhatsAppIdentitiesError(message);
      setDiscordIdentitiesError(message);
      setMatrixIdentitiesError(message);
      setEmailIdentitiesError(message);
      setWebhooksIdentitiesError(message);
      setSignalIdentitiesError(message);
      setTeamsIdentitiesError(message);
      setMattermostIdentitiesError(message);
      setGoogleChatIdentitiesError(message);
      setWebexIdentitiesError(message);
      setFeishuIdentitiesError(message);
      setZulipIdentitiesError(message);
      setLineIdentitiesError(message);
      setViberIdentitiesError(message);
      setFacebookIdentitiesError(message);
      setMastodonIdentitiesError(message);
      setBlueskyIdentitiesError(message);
      setRedditIdentitiesError(message);
      setLinkedInIdentitiesError(message);
      setTwitchIdentitiesError(message);
      setIrcIdentitiesError(message);
      setXmppIdentitiesError(message);
      setGuildedIdentitiesError(message);
      setRevoltIdentitiesError(message);
      setKeybaseIdentitiesError(message);
      setDiscourseIdentitiesError(message);
      setGitterIdentitiesError(message);
      setThreemaIdentitiesError(message);
      setNostrIdentitiesError(message);
      setMumbleIdentitiesError(message);
      setNextcloudTalkIdentitiesError(message);
      setRocketChatIdentitiesError(message);
      setNtfyIdentitiesError(message);
      setGotifyIdentitiesError(message);
      setPumbleIdentitiesError(message);
      setFlockIdentitiesError(message);
      setTwistIdentitiesError(message);
      setDingTalkIdentitiesError(message);
      setZaloIdentitiesError(message);
      setSlackIdentitiesError(message);
    } finally {
      setRefreshing(false);
    }
  };

  const repairAndReconnect = async () => {
    if (props.openworkReconnectBusy) return;
    setReconnectStatus(null);
    setReconnectError(null);

    const ok = await props.reconnectOpenworkServer();
    if (!ok) {
      setReconnectError("Reconnect failed. Check OpenWork URL/token and try again.");
      return;
    }

    setReconnectStatus("Reconnected. Refreshing worker state...");
    await refreshAll({ force: true });
    setReconnectStatus("Reconnected.");
  };

  const upsertTelegram = async (access: "public" | "private") => {
    if (telegramSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;

    const token = telegramToken().trim();
    if (!token) return;

    setTelegramSaving(true);
    setTelegramStatus(null);
    setTelegramError(null);
    try {
      const result = await client.upsertOpenCodeRouterTelegramIdentity(id, {
        token,
        enabled: telegramEnabled(),
        access,
      });
      if (result.ok) {
        const pairingCode = typeof result.telegram?.pairingCode === "string" ? result.telegram.pairingCode.trim() : "";
        if (access === "private" && pairingCode) {
          setTelegramPairingCode(pairingCode);
          setTelegramStatus(`Private bot saved. Pair via /pair ${pairingCode}`);
        } else {
          setTelegramPairingCode(null);
        }
        const username = (result.telegram as any)?.bot?.username;
        if (username) {
          const normalized = String(username).trim().replace(/^@+/, "");
          setTelegramBotUsername(normalized || null);
          if (access !== "private" || !pairingCode) {
            setTelegramStatus(`Saved (@${normalized || String(username)})`);
          }
        } else {
          if (access !== "private" || !pairingCode) {
            setTelegramStatus(result.applied === false ? "Saved (pending apply)." : "Saved.");
          }
        }
      } else {
        setTelegramError("Failed to save.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTelegramError(result.applyError.trim());
      }
      setTelegramToken("");
      void refreshAll({ force: true });
    } catch (error) {
      setTelegramError(formatRequestError(error));
    } finally {
      setTelegramSaving(false);
    }
  };

  const deleteTelegram = async (identityId: string) => {
    if (telegramSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setTelegramSaving(true);
    setTelegramStatus(null);
    setTelegramError(null);
    try {
      const result = await client.deleteOpenCodeRouterTelegramIdentity(id, identityId);
      if (result.ok) {
        setTelegramBotUsername(null);
        setTelegramPairingCode(null);
        setTelegramStatus(result.applied === false ? "Deleted (pending apply)." : "Deleted.");
      } else {
        setTelegramError("Failed to delete.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTelegramError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setTelegramError(formatRequestError(error));
    } finally {
      setTelegramSaving(false);
    }
  };

  const copyTelegramPairingCode = async () => {
    const code = telegramPairingCode();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setTelegramStatus("Pairing code copied.");
    } catch {
      setTelegramError("Could not copy pairing code. Copy it manually.");
    }
  };

  const upsertWhatsApp = async () => {
    if (whatsappSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;

    setWhatsAppSaving(true);
    setWhatsAppStatus(null);
    setWhatsAppError(null);
    try {
      const result = await client.upsertOpenCodeRouterWhatsAppIdentity(id, { enabled: whatsappEnabled() });
      if (result.ok) {
        setWhatsAppStatus(
          result.applied === false
            ? "Created (pending apply). If needed, refresh and retry."
            : "Connected. If first login, scan the WhatsApp QR shown below.",
        );
      } else {
        setWhatsAppError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWhatsAppError(result.applyError.trim());
      }
      void refreshAll({ force: true });
      if (result.ok) {
        for (const delayMs of [1500, 3000, 4500]) {
          setTimeout(() => void refreshAll({ force: true }), delayMs);
        }
      }
    } catch (error) {
      setWhatsAppError(formatRequestError(error));
    } finally {
      setWhatsAppSaving(false);
    }
  };

  const deleteWhatsApp = async (identityId: string) => {
    if (whatsappSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setWhatsAppSaving(true);
    setWhatsAppStatus(null);
    setWhatsAppError(null);
    try {
      const result = await client.deleteOpenCodeRouterWhatsAppIdentity(id, identityId);
      if (result.ok) {
        setWhatsAppStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setWhatsAppError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWhatsAppError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setWhatsAppError(formatRequestError(error));
    } finally {
      setWhatsAppSaving(false);
    }
  };

  const upsertDiscord = async () => {
    if (discordSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const token = discordToken().trim();
    if (!token) return;

    setDiscordSaving(true);
    setDiscordStatus(null);
    setDiscordError(null);
    try {
      const result = await client.upsertOpenCodeRouterDiscordIdentity(id, { token, enabled: discordEnabled() });
      if (result.ok) {
        setDiscordStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setDiscordError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setDiscordError(result.applyError.trim());
      }
      setDiscordToken("");
      void refreshAll({ force: true });
    } catch (error) {
      setDiscordError(formatRequestError(error));
    } finally {
      setDiscordSaving(false);
    }
  };

  const deleteDiscord = async (identityId: string) => {
    if (discordSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setDiscordSaving(true);
    setDiscordStatus(null);
    setDiscordError(null);
    try {
      const result = await client.deleteOpenCodeRouterDiscordIdentity(id, identityId);
      if (result.ok) {
        setDiscordStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setDiscordError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setDiscordError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setDiscordError(formatRequestError(error));
    } finally {
      setDiscordSaving(false);
    }
  };

  const upsertMatrix = async () => {
    if (matrixSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const homeserverUrl = matrixHomeserverUrl().trim();
    const accessToken = matrixAccessToken().trim();
    const userId = matrixUserId().trim();
    if (!homeserverUrl || !accessToken) return;

    setMatrixSaving(true);
    setMatrixStatus(null);
    setMatrixError(null);
    try {
      const result = await client.upsertOpenCodeRouterMatrixIdentity(id, {
        homeserverUrl,
        accessToken,
        ...(userId ? { userId } : {}),
        enabled: matrixEnabled(),
      });
      if (result.ok) {
        setMatrixStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setMatrixError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMatrixError(result.applyError.trim());
      }
      setMatrixAccessToken("");
      void refreshAll({ force: true });
    } catch (error) {
      setMatrixError(formatRequestError(error));
    } finally {
      setMatrixSaving(false);
    }
  };

  const deleteMatrix = async (identityId: string) => {
    if (matrixSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setMatrixSaving(true);
    setMatrixStatus(null);
    setMatrixError(null);
    try {
      const result = await client.deleteOpenCodeRouterMatrixIdentity(id, identityId);
      if (result.ok) {
        setMatrixStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setMatrixError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMatrixError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setMatrixError(formatRequestError(error));
    } finally {
      setMatrixSaving(false);
    }
  };

  const upsertEmail = async () => {
    if (emailSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const smtpHost = emailSmtpHost().trim();
    const smtpPort = Math.trunc(Number(emailSmtpPort().trim() || "0"));
    const smtpUser = emailSmtpUser().trim();
    const smtpPass = emailSmtpPass().trim();
    const fromAddress = emailFromAddress().trim();
    const imapHost = emailImapHost().trim();
    const imapPortRaw = Math.trunc(Number(emailImapPort().trim() || "0"));
    const imapPort = Number.isFinite(imapPortRaw) && imapPortRaw > 0 ? imapPortRaw : undefined;
    const imapUser = emailImapUser().trim();
    const imapPass = emailImapPass().trim();
    if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) return;

    setEmailSaving(true);
    setEmailStatus(null);
    setEmailError(null);
    try {
      const result = await client.upsertOpenCodeRouterEmailIdentity(id, {
        smtpHost,
        smtpPort,
        smtpSecure: emailSmtpSecure(),
        smtpUser,
        smtpPass,
        fromAddress,
        ...(imapHost ? { imapHost } : {}),
        ...(imapPort ? { imapPort } : {}),
        ...(imapHost ? { imapSecure: emailImapSecure() } : {}),
        ...(imapUser ? { imapUser } : {}),
        ...(imapPass ? { imapPass } : {}),
        enabled: emailEnabled(),
      });
      if (result.ok) {
        setEmailStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setEmailError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setEmailError(result.applyError.trim());
      }
      setEmailSmtpPass("");
      setEmailImapPass("");
      void refreshAll({ force: true });
    } catch (error) {
      setEmailError(formatRequestError(error));
    } finally {
      setEmailSaving(false);
    }
  };

  const deleteEmail = async (identityId: string) => {
    if (emailSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setEmailSaving(true);
    setEmailStatus(null);
    setEmailError(null);
    try {
      const result = await client.deleteOpenCodeRouterEmailIdentity(id, identityId);
      if (result.ok) {
        setEmailStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setEmailError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setEmailError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setEmailError(formatRequestError(error));
    } finally {
      setEmailSaving(false);
    }
  };

  const upsertWebhooks = async () => {
    if (webhooksSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const endpointUrl = webhooksEndpointUrl().trim();
    const authHeader = webhooksAuthHeader().trim();
    if (!endpointUrl) return;

    setWebhooksSaving(true);
    setWebhooksStatus(null);
    setWebhooksError(null);
    try {
      const result = await client.upsertOpenCodeRouterWebhooksIdentity(id, {
        endpointUrl,
        ...(authHeader ? { authHeader } : {}),
        enabled: webhooksEnabled(),
      });
      if (result.ok) {
        setWebhooksStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setWebhooksError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWebhooksError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setWebhooksError(formatRequestError(error));
    } finally {
      setWebhooksSaving(false);
    }
  };

  const deleteWebhooks = async (identityId: string) => {
    if (webhooksSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setWebhooksSaving(true);
    setWebhooksStatus(null);
    setWebhooksError(null);
    try {
      const result = await client.deleteOpenCodeRouterWebhooksIdentity(id, identityId);
      if (result.ok) {
        setWebhooksStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setWebhooksError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWebhooksError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setWebhooksError(formatRequestError(error));
    } finally {
      setWebhooksSaving(false);
    }
  };

  const upsertSignal = async () => {
    if (signalSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const endpointUrl = signalEndpointUrl().trim();
    const number = signalNumber().trim();
    const authToken = signalAuthToken().trim();
    if (!endpointUrl || !number) return;

    setSignalSaving(true);
    setSignalStatus(null);
    setSignalError(null);
    try {
      const result = await client.upsertOpenCodeRouterSignalIdentity(id, {
        endpointUrl,
        number,
        ...(authToken ? { authToken } : {}),
        enabled: signalEnabled(),
      });
      if (result.ok) {
        setSignalStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setSignalError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setSignalError(result.applyError.trim());
      }
      setSignalAuthToken("");
      void refreshAll({ force: true });
    } catch (error) {
      setSignalError(formatRequestError(error));
    } finally {
      setSignalSaving(false);
    }
  };

  const deleteSignal = async (identityId: string) => {
    if (signalSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setSignalSaving(true);
    setSignalStatus(null);
    setSignalError(null);
    try {
      const result = await client.deleteOpenCodeRouterSignalIdentity(id, identityId);
      if (result.ok) {
        setSignalStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setSignalError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setSignalError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setSignalError(formatRequestError(error));
    } finally {
      setSignalSaving(false);
    }
  };

  const upsertTeams = async () => {
    if (teamsSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = teamsWebhookUrl().trim();
    if (!webhookUrl) return;

    setTeamsSaving(true);
    setTeamsStatus(null);
    setTeamsError(null);
    try {
      const result = await client.upsertOpenCodeRouterTeamsIdentity(id, {
        webhookUrl,
        enabled: teamsEnabled(),
      });
      if (result.ok) {
        setTeamsStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setTeamsError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTeamsError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setTeamsError(formatRequestError(error));
    } finally {
      setTeamsSaving(false);
    }
  };

  const deleteTeams = async (identityId: string) => {
    if (teamsSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setTeamsSaving(true);
    setTeamsStatus(null);
    setTeamsError(null);
    try {
      const result = await client.deleteOpenCodeRouterTeamsIdentity(id, identityId);
      if (result.ok) {
        setTeamsStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setTeamsError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTeamsError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setTeamsError(formatRequestError(error));
    } finally {
      setTeamsSaving(false);
    }
  };

  const upsertMattermost = async () => {
    if (mattermostSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = mattermostWebhookUrl().trim();
    if (!webhookUrl) return;
    setMattermostSaving(true);
    setMattermostStatus(null);
    setMattermostError(null);
    try {
      const result = await client.upsertOpenCodeRouterMattermostIdentity(id, { webhookUrl, enabled: mattermostEnabled() });
      if (result.ok) {
        setMattermostStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setMattermostError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMattermostError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setMattermostError(formatRequestError(error));
    } finally {
      setMattermostSaving(false);
    }
  };

  const deleteMattermost = async (identityId: string) => {
    if (mattermostSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setMattermostSaving(true);
    setMattermostStatus(null);
    setMattermostError(null);
    try {
      const result = await client.deleteOpenCodeRouterMattermostIdentity(id, identityId);
      if (result.ok) {
        setMattermostStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setMattermostError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMattermostError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setMattermostError(formatRequestError(error));
    } finally {
      setMattermostSaving(false);
    }
  };

  const upsertGoogleChat = async () => {
    if (googleChatSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = googleChatWebhookUrl().trim();
    if (!webhookUrl) return;
    setGoogleChatSaving(true);
    setGoogleChatStatus(null);
    setGoogleChatError(null);
    try {
      const result = await client.upsertOpenCodeRouterGoogleChatIdentity(id, { webhookUrl, enabled: googleChatEnabled() });
      if (result.ok) {
        setGoogleChatStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setGoogleChatError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setGoogleChatError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setGoogleChatError(formatRequestError(error));
    } finally {
      setGoogleChatSaving(false);
    }
  };

  const deleteGoogleChat = async (identityId: string) => {
    if (googleChatSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setGoogleChatSaving(true);
    setGoogleChatStatus(null);
    setGoogleChatError(null);
    try {
      const result = await client.deleteOpenCodeRouterGoogleChatIdentity(id, identityId);
      if (result.ok) {
        setGoogleChatStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setGoogleChatError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setGoogleChatError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setGoogleChatError(formatRequestError(error));
    } finally {
      setGoogleChatSaving(false);
    }
  };

  const upsertWebex = async () => {
    if (webexSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = webexWebhookUrl().trim();
    if (!webhookUrl) return;
    setWebexSaving(true);
    setWebexStatus(null);
    setWebexError(null);
    try {
      const result = await client.upsertOpenCodeRouterWebexIdentity(id, { webhookUrl, enabled: webexEnabled() });
      if (result.ok) {
        setWebexStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setWebexError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWebexError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setWebexError(formatRequestError(error));
    } finally {
      setWebexSaving(false);
    }
  };

  const deleteWebex = async (identityId: string) => {
    if (webexSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setWebexSaving(true);
    setWebexStatus(null);
    setWebexError(null);
    try {
      const result = await client.deleteOpenCodeRouterWebexIdentity(id, identityId);
      if (result.ok) {
        setWebexStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setWebexError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setWebexError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setWebexError(formatRequestError(error));
    } finally {
      setWebexSaving(false);
    }
  };

  const upsertFeishu = async () => {
    if (feishuSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = feishuWebhookUrl().trim();
    if (!webhookUrl) return;
    setFeishuSaving(true);
    setFeishuStatus(null);
    setFeishuError(null);
    try {
      const result = await client.upsertOpenCodeRouterFeishuIdentity(id, { webhookUrl, enabled: feishuEnabled() });
      if (result.ok) {
        setFeishuStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setFeishuError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setFeishuError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setFeishuError(formatRequestError(error));
    } finally {
      setFeishuSaving(false);
    }
  };

  const deleteFeishu = async (identityId: string) => {
    if (feishuSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setFeishuSaving(true);
    setFeishuStatus(null);
    setFeishuError(null);
    try {
      const result = await client.deleteOpenCodeRouterFeishuIdentity(id, identityId);
      if (result.ok) {
        setFeishuStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setFeishuError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setFeishuError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setFeishuError(formatRequestError(error));
    } finally {
      setFeishuSaving(false);
    }
  };

  const upsertZulip = async () => {
    if (zulipSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = zulipWebhookUrl().trim();
    if (!webhookUrl) return;
    setZulipSaving(true);
    setZulipStatus(null);
    setZulipError(null);
    try {
      const result = await client.upsertOpenCodeRouterZulipIdentity(id, { webhookUrl, enabled: zulipEnabled() });
      if (result.ok) {
        setZulipStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setZulipError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setZulipError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setZulipError(formatRequestError(error));
    } finally {
      setZulipSaving(false);
    }
  };

  const deleteZulip = async (identityId: string) => {
    if (zulipSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setZulipSaving(true);
    setZulipStatus(null);
    setZulipError(null);
    try {
      const result = await client.deleteOpenCodeRouterZulipIdentity(id, identityId);
      if (result.ok) {
        setZulipStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setZulipError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setZulipError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setZulipError(formatRequestError(error));
    } finally {
      setZulipSaving(false);
    }
  };

  const upsertLine = async () => {
    if (lineSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = lineWebhookUrl().trim();
    if (!webhookUrl) return;
    setLineSaving(true);
    setLineStatus(null);
    setLineError(null);
    try {
      const result = await client.upsertOpenCodeRouterLineIdentity(id, { webhookUrl, enabled: lineEnabled() });
      if (result.ok) {
        setLineStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setLineError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setLineError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setLineError(formatRequestError(error));
    } finally {
      setLineSaving(false);
    }
  };

  const deleteLine = async (identityId: string) => {
    if (lineSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setLineSaving(true);
    setLineStatus(null);
    setLineError(null);
    try {
      const result = await client.deleteOpenCodeRouterLineIdentity(id, identityId);
      if (result.ok) {
        setLineStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setLineError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setLineError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setLineError(formatRequestError(error));
    } finally {
      setLineSaving(false);
    }
  };

  const upsertViber = async () => {
    if (viberSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = viberWebhookUrl().trim();
    if (!webhookUrl) return;
    setViberSaving(true);
    setViberStatus(null);
    setViberError(null);
    try {
      const result = await client.upsertOpenCodeRouterViberIdentity(id, { webhookUrl, enabled: viberEnabled() });
      if (result.ok) {
        setViberStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setViberError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setViberError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setViberError(formatRequestError(error));
    } finally {
      setViberSaving(false);
    }
  };

  const deleteViber = async (identityId: string) => {
    if (viberSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setViberSaving(true);
    setViberStatus(null);
    setViberError(null);
    try {
      const result = await client.deleteOpenCodeRouterViberIdentity(id, identityId);
      if (result.ok) {
        setViberStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setViberError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setViberError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setViberError(formatRequestError(error));
    } finally {
      setViberSaving(false);
    }
  };

  const upsertFacebook = async () => {
    if (facebookSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = facebookWebhookUrl().trim();
    if (!webhookUrl) return;
    setFacebookSaving(true);
    setFacebookStatus(null);
    setFacebookError(null);
    try {
      const result = await client.upsertOpenCodeRouterFacebookIdentity(id, { webhookUrl, enabled: facebookEnabled() });
      if (result.ok) {
        setFacebookStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setFacebookError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setFacebookError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setFacebookError(formatRequestError(error));
    } finally {
      setFacebookSaving(false);
    }
  };

  const deleteFacebook = async (identityId: string) => {
    if (facebookSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setFacebookSaving(true);
    setFacebookStatus(null);
    setFacebookError(null);
    try {
      const result = await client.deleteOpenCodeRouterFacebookIdentity(id, identityId);
      if (result.ok) {
        setFacebookStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setFacebookError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setFacebookError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setFacebookError(formatRequestError(error));
    } finally {
      setFacebookSaving(false);
    }
  };

  const upsertMastodon = async () => {
    if (mastodonSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = mastodonWebhookUrl().trim();
    if (!webhookUrl) return;
    setMastodonSaving(true);
    setMastodonStatus(null);
    setMastodonError(null);
    try {
      const result = await client.upsertOpenCodeRouterMastodonIdentity(id, { webhookUrl, enabled: mastodonEnabled() });
      if (result.ok) {
        setMastodonStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setMastodonError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMastodonError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setMastodonError(formatRequestError(error));
    } finally {
      setMastodonSaving(false);
    }
  };

  const deleteMastodon = async (identityId: string) => {
    if (mastodonSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setMastodonSaving(true);
    setMastodonStatus(null);
    setMastodonError(null);
    try {
      const result = await client.deleteOpenCodeRouterMastodonIdentity(id, identityId);
      if (result.ok) {
        setMastodonStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setMastodonError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setMastodonError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setMastodonError(formatRequestError(error));
    } finally {
      setMastodonSaving(false);
    }
  };

  const upsertBluesky = async () => {
    if (blueskySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = blueskyWebhookUrl().trim();
    if (!webhookUrl) return;
    setBlueskySaving(true);
    setBlueskyStatus(null);
    setBlueskyError(null);
    try {
      const result = await client.upsertOpenCodeRouterBlueskyIdentity(id, { webhookUrl, enabled: blueskyEnabled() });
      if (result.ok) {
        setBlueskyStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setBlueskyError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setBlueskyError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setBlueskyError(formatRequestError(error));
    } finally {
      setBlueskySaving(false);
    }
  };

  const deleteBluesky = async (identityId: string) => {
    if (blueskySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setBlueskySaving(true);
    setBlueskyStatus(null);
    setBlueskyError(null);
    try {
      const result = await client.deleteOpenCodeRouterBlueskyIdentity(id, identityId);
      if (result.ok) {
        setBlueskyStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setBlueskyError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setBlueskyError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setBlueskyError(formatRequestError(error));
    } finally {
      setBlueskySaving(false);
    }
  };

  const upsertReddit = async () => {
    if (redditSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = redditWebhookUrl().trim();
    if (!webhookUrl) return;
    setRedditSaving(true);
    setRedditStatus(null);
    setRedditError(null);
    try {
      const result = await client.upsertOpenCodeRouterRedditIdentity(id, { webhookUrl, enabled: redditEnabled() });
      if (result.ok) {
        setRedditStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setRedditError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setRedditError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setRedditError(formatRequestError(error));
    } finally {
      setRedditSaving(false);
    }
  };

  const deleteReddit = async (identityId: string) => {
    if (redditSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setRedditSaving(true);
    setRedditStatus(null);
    setRedditError(null);
    try {
      const result = await client.deleteOpenCodeRouterRedditIdentity(id, identityId);
      if (result.ok) {
        setRedditStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setRedditError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setRedditError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setRedditError(formatRequestError(error));
    } finally {
      setRedditSaving(false);
    }
  };

  const upsertLinkedIn = async () => {
    if (linkedinSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = linkedinWebhookUrl().trim();
    if (!webhookUrl) return;
    setLinkedInSaving(true);
    setLinkedInStatus(null);
    setLinkedInError(null);
    try {
      const result = await client.upsertOpenCodeRouterLinkedInIdentity(id, { webhookUrl, enabled: linkedinEnabled() });
      if (result.ok) {
        setLinkedInStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setLinkedInError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setLinkedInError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setLinkedInError(formatRequestError(error));
    } finally {
      setLinkedInSaving(false);
    }
  };

  const deleteLinkedIn = async (identityId: string) => {
    if (linkedinSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setLinkedInSaving(true);
    setLinkedInStatus(null);
    setLinkedInError(null);
    try {
      const result = await client.deleteOpenCodeRouterLinkedInIdentity(id, identityId);
      if (result.ok) {
        setLinkedInStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setLinkedInError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setLinkedInError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setLinkedInError(formatRequestError(error));
    } finally {
      setLinkedInSaving(false);
    }
  };

  const upsertTwitch = async () => {
    if (twitchSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = twitchWebhookUrl().trim();
    if (!webhookUrl) return;
    setTwitchSaving(true);
    setTwitchStatus(null);
    setTwitchError(null);
    try {
      const result = await client.upsertOpenCodeRouterTwitchIdentity(id, { webhookUrl, enabled: twitchEnabled() });
      if (result.ok) {
        setTwitchStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setTwitchError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTwitchError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setTwitchError(formatRequestError(error));
    } finally {
      setTwitchSaving(false);
    }
  };

  const deleteTwitch = async (identityId: string) => {
    if (twitchSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setTwitchSaving(true);
    setTwitchStatus(null);
    setTwitchError(null);
    try {
      const result = await client.deleteOpenCodeRouterTwitchIdentity(id, identityId);
      if (result.ok) {
        setTwitchStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setTwitchError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setTwitchError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setTwitchError(formatRequestError(error));
    } finally {
      setTwitchSaving(false);
    }
  };

  const upsertIrc = async () => {
    if (ircSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = ircWebhookUrl().trim();
    if (!webhookUrl) return;
    setIrcSaving(true);
    setIrcStatus(null);
    setIrcError(null);
    try {
      const result = await client.upsertOpenCodeRouterIrcIdentity(id, { webhookUrl, enabled: ircEnabled() });
      if (result.ok) {
        setIrcStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setIrcError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setIrcError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setIrcError(formatRequestError(error));
    } finally {
      setIrcSaving(false);
    }
  };

  const deleteIrc = async (identityId: string) => {
    if (ircSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setIrcSaving(true);
    setIrcStatus(null);
    setIrcError(null);
    try {
      const result = await client.deleteOpenCodeRouterIrcIdentity(id, identityId);
      if (result.ok) {
        setIrcStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setIrcError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setIrcError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setIrcError(formatRequestError(error));
    } finally {
      setIrcSaving(false);
    }
  };

  const upsertXmpp = async () => {
    if (xmppSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = xmppWebhookUrl().trim();
    if (!webhookUrl) return;
    setXmppSaving(true);
    setXmppStatus(null);
    setXmppError(null);
    try {
      const result = await client.upsertOpenCodeRouterXmppIdentity(id, { webhookUrl, enabled: xmppEnabled() });
      if (result.ok) {
        setXmppStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setXmppError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setXmppError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setXmppError(formatRequestError(error));
    } finally {
      setXmppSaving(false);
    }
  };

  const deleteXmpp = async (identityId: string) => {
    if (xmppSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setXmppSaving(true);
    setXmppStatus(null);
    setXmppError(null);
    try {
      const result = await client.deleteOpenCodeRouterXmppIdentity(id, identityId);
      if (result.ok) {
        setXmppStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setXmppError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setXmppError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setXmppError(formatRequestError(error));
    } finally {
      setXmppSaving(false);
    }
  };

  const upsertGuilded = async () => {
    if (guildedSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = guildedWebhookUrl().trim();
    if (!webhookUrl) return;
    setGuildedSaving(true);
    setGuildedStatus(null);
    setGuildedError(null);
    try {
      const result = await client.upsertOpenCodeRouterGuildedIdentity(id, { webhookUrl, enabled: guildedEnabled() });
      if (result.ok) {
        setGuildedStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setGuildedError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setGuildedError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setGuildedError(formatRequestError(error));
    } finally {
      setGuildedSaving(false);
    }
  };

  const deleteGuilded = async (identityId: string) => {
    if (guildedSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setGuildedSaving(true);
    setGuildedStatus(null);
    setGuildedError(null);
    try {
      const result = await client.deleteOpenCodeRouterGuildedIdentity(id, identityId);
      if (result.ok) {
        setGuildedStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setGuildedError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setGuildedError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setGuildedError(formatRequestError(error));
    } finally {
      setGuildedSaving(false);
    }
  };

  const upsertRevolt = async () => {
    if (revoltSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = revoltWebhookUrl().trim();
    if (!webhookUrl) return;
    setRevoltSaving(true);
    setRevoltStatus(null);
    setRevoltError(null);
    try {
      const result = await client.upsertOpenCodeRouterRevoltIdentity(id, { webhookUrl, enabled: revoltEnabled() });
      if (result.ok) {
        setRevoltStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setRevoltError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setRevoltError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setRevoltError(formatRequestError(error));
    } finally {
      setRevoltSaving(false);
    }
  };

  const deleteRevolt = async (identityId: string) => {
    if (revoltSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setRevoltSaving(true);
    setRevoltStatus(null);
    setRevoltError(null);
    try {
      const result = await client.deleteOpenCodeRouterRevoltIdentity(id, identityId);
      if (result.ok) {
        setRevoltStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setRevoltError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setRevoltError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setRevoltError(formatRequestError(error));
    } finally {
      setRevoltSaving(false);
    }
  };

  const upsertKeybase = async () => {
    if (keybaseSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = keybaseWebhookUrl().trim();
    if (!webhookUrl) return;
    setKeybaseSaving(true);
    setKeybaseStatus(null);
    setKeybaseError(null);
    try {
      const result = await client.upsertOpenCodeRouterKeybaseIdentity(id, { webhookUrl, enabled: keybaseEnabled() });
      if (result.ok) {
        setKeybaseStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setKeybaseError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setKeybaseError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setKeybaseError(formatRequestError(error));
    } finally {
      setKeybaseSaving(false);
    }
  };

  const deleteKeybase = async (identityId: string) => {
    if (keybaseSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setKeybaseSaving(true);
    setKeybaseStatus(null);
    setKeybaseError(null);
    try {
      const result = await client.deleteOpenCodeRouterKeybaseIdentity(id, identityId);
      if (result.ok) {
        setKeybaseStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setKeybaseError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setKeybaseError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setKeybaseError(formatRequestError(error));
    } finally {
      setKeybaseSaving(false);
    }
  };

  const upsertDiscourse = async () => {
    if (discourseSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = discourseWebhookUrl().trim();
    if (!webhookUrl) return;
    setDiscourseSaving(true);
    setDiscourseStatus(null);
    setDiscourseError(null);
    try {
      const result = await client.upsertOpenCodeRouterDiscourseIdentity(id, { webhookUrl, enabled: discourseEnabled() });
      if (result.ok) {
        setDiscourseStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      } else {
        setDiscourseError("Failed to connect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setDiscourseError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setDiscourseError(formatRequestError(error));
    } finally {
      setDiscourseSaving(false);
    }
  };

  const deleteDiscourse = async (identityId: string) => {
    if (discourseSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setDiscourseSaving(true);
    setDiscourseStatus(null);
    setDiscourseError(null);
    try {
      const result = await client.deleteOpenCodeRouterDiscourseIdentity(id, identityId);
      if (result.ok) {
        setDiscourseStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      } else {
        setDiscourseError("Failed to disconnect.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setDiscourseError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setDiscourseError(formatRequestError(error));
    } finally {
      setDiscourseSaving(false);
    }
  };

  const upsertGitter = async () => {
    if (gitterSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = gitterWebhookUrl().trim();
    if (!webhookUrl) return;
    setGitterSaving(true); setGitterStatus(null); setGitterError(null);
    try {
      const result = await client.upsertOpenCodeRouterGitterIdentity(id, { webhookUrl, enabled: gitterEnabled() });
      if (result.ok) setGitterStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setGitterError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setGitterError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setGitterError(formatRequestError(error));
    } finally {
      setGitterSaving(false);
    }
  };

  const deleteGitter = async (identityId: string) => {
    if (gitterSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setGitterSaving(true); setGitterStatus(null); setGitterError(null);
    try {
      const result = await client.deleteOpenCodeRouterGitterIdentity(id, identityId);
      if (result.ok) setGitterStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setGitterError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setGitterError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setGitterError(formatRequestError(error));
    } finally {
      setGitterSaving(false);
    }
  };

  const upsertThreema = async () => {
    if (threemaSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = threemaWebhookUrl().trim();
    if (!webhookUrl) return;
    setThreemaSaving(true); setThreemaStatus(null); setThreemaError(null);
    try {
      const result = await client.upsertOpenCodeRouterThreemaIdentity(id, { webhookUrl, enabled: threemaEnabled() });
      if (result.ok) setThreemaStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setThreemaError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setThreemaError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setThreemaError(formatRequestError(error));
    } finally {
      setThreemaSaving(false);
    }
  };

  const deleteThreema = async (identityId: string) => {
    if (threemaSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setThreemaSaving(true); setThreemaStatus(null); setThreemaError(null);
    try {
      const result = await client.deleteOpenCodeRouterThreemaIdentity(id, identityId);
      if (result.ok) setThreemaStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setThreemaError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setThreemaError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setThreemaError(formatRequestError(error));
    } finally {
      setThreemaSaving(false);
    }
  };

  const upsertNostr = async () => {
    if (nostrSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = nostrWebhookUrl().trim();
    if (!webhookUrl) return;
    setNostrSaving(true); setNostrStatus(null); setNostrError(null);
    try {
      const result = await client.upsertOpenCodeRouterNostrIdentity(id, { webhookUrl, enabled: nostrEnabled() });
      if (result.ok) setNostrStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setNostrError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNostrError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNostrError(formatRequestError(error));
    } finally {
      setNostrSaving(false);
    }
  };

  const deleteNostr = async (identityId: string) => {
    if (nostrSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setNostrSaving(true); setNostrStatus(null); setNostrError(null);
    try {
      const result = await client.deleteOpenCodeRouterNostrIdentity(id, identityId);
      if (result.ok) setNostrStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setNostrError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNostrError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNostrError(formatRequestError(error));
    } finally {
      setNostrSaving(false);
    }
  };

  const upsertMumble = async () => {
    if (mumbleSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = mumbleWebhookUrl().trim();
    if (!webhookUrl) return;
    setMumbleSaving(true); setMumbleStatus(null); setMumbleError(null);
    try {
      const result = await client.upsertOpenCodeRouterMumbleIdentity(id, { webhookUrl, enabled: mumbleEnabled() });
      if (result.ok) setMumbleStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setMumbleError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setMumbleError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setMumbleError(formatRequestError(error));
    } finally {
      setMumbleSaving(false);
    }
  };

  const deleteMumble = async (identityId: string) => {
    if (mumbleSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setMumbleSaving(true); setMumbleStatus(null); setMumbleError(null);
    try {
      const result = await client.deleteOpenCodeRouterMumbleIdentity(id, identityId);
      if (result.ok) setMumbleStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setMumbleError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setMumbleError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setMumbleError(formatRequestError(error));
    } finally {
      setMumbleSaving(false);
    }
  };

  const upsertNextcloudTalk = async () => {
    if (nextcloudTalkSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = nextcloudTalkWebhookUrl().trim();
    if (!webhookUrl) return;
    setNextcloudTalkSaving(true); setNextcloudTalkStatus(null); setNextcloudTalkError(null);
    try {
      const result = await client.upsertOpenCodeRouterNextcloudTalkIdentity(id, { webhookUrl, enabled: nextcloudTalkEnabled() });
      if (result.ok) setNextcloudTalkStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setNextcloudTalkError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNextcloudTalkError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNextcloudTalkError(formatRequestError(error));
    } finally {
      setNextcloudTalkSaving(false);
    }
  };

  const deleteNextcloudTalk = async (identityId: string) => {
    if (nextcloudTalkSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setNextcloudTalkSaving(true); setNextcloudTalkStatus(null); setNextcloudTalkError(null);
    try {
      const result = await client.deleteOpenCodeRouterNextcloudTalkIdentity(id, identityId);
      if (result.ok) setNextcloudTalkStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setNextcloudTalkError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNextcloudTalkError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNextcloudTalkError(formatRequestError(error));
    } finally {
      setNextcloudTalkSaving(false);
    }
  };

  const upsertRocketChat = async () => {
    if (rocketChatSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = rocketChatWebhookUrl().trim();
    if (!webhookUrl) return;
    setRocketChatSaving(true); setRocketChatStatus(null); setRocketChatError(null);
    try {
      const result = await client.upsertOpenCodeRouterRocketChatIdentity(id, { webhookUrl, enabled: rocketChatEnabled() });
      if (result.ok) setRocketChatStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setRocketChatError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setRocketChatError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setRocketChatError(formatRequestError(error));
    } finally {
      setRocketChatSaving(false);
    }
  };

  const deleteRocketChat = async (identityId: string) => {
    if (rocketChatSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setRocketChatSaving(true); setRocketChatStatus(null); setRocketChatError(null);
    try {
      const result = await client.deleteOpenCodeRouterRocketChatIdentity(id, identityId);
      if (result.ok) setRocketChatStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setRocketChatError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setRocketChatError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setRocketChatError(formatRequestError(error));
    } finally {
      setRocketChatSaving(false);
    }
  };

  const upsertNtfy = async () => {
    if (ntfySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = ntfyWebhookUrl().trim();
    if (!webhookUrl) return;
    setNtfySaving(true); setNtfyStatus(null); setNtfyError(null);
    try {
      const result = await client.upsertOpenCodeRouterNtfyIdentity(id, { webhookUrl, enabled: ntfyEnabled() });
      if (result.ok) setNtfyStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setNtfyError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNtfyError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNtfyError(formatRequestError(error));
    } finally {
      setNtfySaving(false);
    }
  };

  const deleteNtfy = async (identityId: string) => {
    if (ntfySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setNtfySaving(true); setNtfyStatus(null); setNtfyError(null);
    try {
      const result = await client.deleteOpenCodeRouterNtfyIdentity(id, identityId);
      if (result.ok) setNtfyStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setNtfyError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setNtfyError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setNtfyError(formatRequestError(error));
    } finally {
      setNtfySaving(false);
    }
  };

  const upsertGotify = async () => {
    if (gotifySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = gotifyWebhookUrl().trim();
    if (!webhookUrl) return;
    setGotifySaving(true); setGotifyStatus(null); setGotifyError(null);
    try {
      const result = await client.upsertOpenCodeRouterGotifyIdentity(id, { webhookUrl, enabled: gotifyEnabled() });
      if (result.ok) setGotifyStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setGotifyError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setGotifyError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setGotifyError(formatRequestError(error));
    } finally {
      setGotifySaving(false);
    }
  };

  const deleteGotify = async (identityId: string) => {
    if (gotifySaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setGotifySaving(true); setGotifyStatus(null); setGotifyError(null);
    try {
      const result = await client.deleteOpenCodeRouterGotifyIdentity(id, identityId);
      if (result.ok) setGotifyStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setGotifyError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setGotifyError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setGotifyError(formatRequestError(error));
    } finally {
      setGotifySaving(false);
    }
  };

  const upsertPumble = async () => {
    if (pumbleSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = pumbleWebhookUrl().trim();
    if (!webhookUrl) return;
    setPumbleSaving(true); setPumbleStatus(null); setPumbleError(null);
    try {
      const result = await client.upsertOpenCodeRouterPumbleIdentity(id, { webhookUrl, enabled: pumbleEnabled() });
      if (result.ok) setPumbleStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setPumbleError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setPumbleError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setPumbleError(formatRequestError(error));
    } finally {
      setPumbleSaving(false);
    }
  };

  const deletePumble = async (identityId: string) => {
    if (pumbleSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setPumbleSaving(true); setPumbleStatus(null); setPumbleError(null);
    try {
      const result = await client.deleteOpenCodeRouterPumbleIdentity(id, identityId);
      if (result.ok) setPumbleStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setPumbleError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setPumbleError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setPumbleError(formatRequestError(error));
    } finally {
      setPumbleSaving(false);
    }
  };

  const upsertFlock = async () => {
    if (flockSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = flockWebhookUrl().trim();
    if (!webhookUrl) return;
    setFlockSaving(true); setFlockStatus(null); setFlockError(null);
    try {
      const result = await client.upsertOpenCodeRouterFlockIdentity(id, { webhookUrl, enabled: flockEnabled() });
      if (result.ok) setFlockStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setFlockError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setFlockError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setFlockError(formatRequestError(error));
    } finally {
      setFlockSaving(false);
    }
  };

  const deleteFlock = async (identityId: string) => {
    if (flockSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setFlockSaving(true); setFlockStatus(null); setFlockError(null);
    try {
      const result = await client.deleteOpenCodeRouterFlockIdentity(id, identityId);
      if (result.ok) setFlockStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setFlockError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setFlockError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setFlockError(formatRequestError(error));
    } finally {
      setFlockSaving(false);
    }
  };

  const upsertTwist = async () => {
    if (twistSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = twistWebhookUrl().trim();
    if (!webhookUrl) return;
    setTwistSaving(true); setTwistStatus(null); setTwistError(null);
    try {
      const result = await client.upsertOpenCodeRouterTwistIdentity(id, { webhookUrl, enabled: twistEnabled() });
      if (result.ok) setTwistStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setTwistError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setTwistError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setTwistError(formatRequestError(error));
    } finally {
      setTwistSaving(false);
    }
  };

  const deleteTwist = async (identityId: string) => {
    if (twistSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setTwistSaving(true); setTwistStatus(null); setTwistError(null);
    try {
      const result = await client.deleteOpenCodeRouterTwistIdentity(id, identityId);
      if (result.ok) setTwistStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setTwistError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setTwistError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setTwistError(formatRequestError(error));
    } finally {
      setTwistSaving(false);
    }
  };

  const upsertDingTalk = async () => {
    if (dingtalkSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = dingtalkWebhookUrl().trim();
    if (!webhookUrl) return;
    setDingTalkSaving(true); setDingTalkStatus(null); setDingTalkError(null);
    try {
      const result = await client.upsertOpenCodeRouterDingTalkIdentity(id, { webhookUrl, enabled: dingtalkEnabled() });
      if (result.ok) setDingTalkStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setDingTalkError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setDingTalkError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setDingTalkError(formatRequestError(error));
    } finally {
      setDingTalkSaving(false);
    }
  };

  const deleteDingTalk = async (identityId: string) => {
    if (dingtalkSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setDingTalkSaving(true); setDingTalkStatus(null); setDingTalkError(null);
    try {
      const result = await client.deleteOpenCodeRouterDingTalkIdentity(id, identityId);
      if (result.ok) setDingTalkStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setDingTalkError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setDingTalkError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setDingTalkError(formatRequestError(error));
    } finally {
      setDingTalkSaving(false);
    }
  };

  const upsertZalo = async () => {
    if (zaloSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    const webhookUrl = zaloWebhookUrl().trim();
    if (!webhookUrl) return;
    setZaloSaving(true); setZaloStatus(null); setZaloError(null);
    try {
      const result = await client.upsertOpenCodeRouterZaloIdentity(id, { webhookUrl, enabled: zaloEnabled() });
      if (result.ok) setZaloStatus(result.applied === false ? "Saved (pending apply)." : "Connected.");
      else setZaloError("Failed to connect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setZaloError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setZaloError(formatRequestError(error));
    } finally {
      setZaloSaving(false);
    }
  };

  const deleteZalo = async (identityId: string) => {
    if (zaloSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;
    setZaloSaving(true); setZaloStatus(null); setZaloError(null);
    try {
      const result = await client.deleteOpenCodeRouterZaloIdentity(id, identityId);
      if (result.ok) setZaloStatus(result.applied === false ? "Disconnected (pending apply)." : "Disconnected.");
      else setZaloError("Failed to disconnect.");
      if (typeof result.applyError === "string" && result.applyError.trim()) setZaloError(result.applyError.trim());
      void refreshAll({ force: true });
    } catch (error) {
      setZaloError(formatRequestError(error));
    } finally {
      setZaloSaving(false);
    }
  };

  const upsertSlack = async () => {
    if (slackSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;

    const botToken = slackBotToken().trim();
    const appToken = slackAppToken().trim();
    if (!botToken || !appToken) return;

    setSlackSaving(true);
    setSlackStatus(null);
    setSlackError(null);
    try {
      const result = await client.upsertOpenCodeRouterSlackIdentity(id, { botToken, appToken, enabled: slackEnabled() });
      if (result.ok) {
        setSlackStatus(result.applied === false ? "Saved (pending apply)." : "Saved.");
      } else {
        setSlackError("Failed to save.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setSlackError(result.applyError.trim());
      }
      setSlackBotToken("");
      setSlackAppToken("");
      void refreshAll({ force: true });
    } catch (error) {
      setSlackError(formatRequestError(error));
    } finally {
      setSlackSaving(false);
    }
  };

  const deleteSlack = async (identityId: string) => {
    if (slackSaving()) return;
    if (!serverReady()) return;
    const id = workspaceId();
    if (!id) return;
    const client = openworkServerClient();
    if (!client) return;
    if (!identityId.trim()) return;

    setSlackSaving(true);
    setSlackStatus(null);
    setSlackError(null);
    try {
      const result = await client.deleteOpenCodeRouterSlackIdentity(id, identityId);
      if (result.ok) {
        setSlackStatus(result.applied === false ? "Deleted (pending apply)." : "Deleted.");
      } else {
        setSlackError("Failed to delete.");
      }
      if (typeof result.applyError === "string" && result.applyError.trim()) {
        setSlackError(result.applyError.trim());
      }
      void refreshAll({ force: true });
    } catch (error) {
      setSlackError(formatRequestError(error));
    } finally {
      setSlackSaving(false);
    }
  };

  createEffect(() => {
    const baseUrl = scopedOpenworkBaseUrl().trim();
    const id = workspaceId();
    const nextKey = `${baseUrl}|${id}`;
    if (nextKey === lastResetKey) return;
    lastResetKey = nextKey;

    setHealth(null);
    setHealthError(null);
    setTelegramIdentities([]);
    setTelegramIdentitiesError(null);
    setTelegramBotUsername(null);
    setTelegramPairingCode(null);
    setWhatsAppIdentities([]);
    setWhatsAppIdentitiesError(null);
    setDiscordIdentities([]);
    setDiscordIdentitiesError(null);
    setMatrixIdentities([]);
    setMatrixIdentitiesError(null);
    setEmailIdentities([]);
    setEmailIdentitiesError(null);
    setWebhooksIdentities([]);
    setWebhooksIdentitiesError(null);
    setSignalIdentities([]);
    setSignalIdentitiesError(null);
    setTeamsIdentities([]);
    setTeamsIdentitiesError(null);
    setMattermostIdentities([]);
    setMattermostIdentitiesError(null);
    setGoogleChatIdentities([]);
    setGoogleChatIdentitiesError(null);
    setWebexIdentities([]);
    setWebexIdentitiesError(null);
    setFeishuIdentities([]);
    setFeishuIdentitiesError(null);
    setZulipIdentities([]);
    setZulipIdentitiesError(null);
    setLineIdentities([]);
    setLineIdentitiesError(null);
    setViberIdentities([]);
    setViberIdentitiesError(null);
    setFacebookIdentities([]);
    setFacebookIdentitiesError(null);
    setMastodonIdentities([]);
    setMastodonIdentitiesError(null);
    setBlueskyIdentities([]);
    setBlueskyIdentitiesError(null);
    setRedditIdentities([]);
    setRedditIdentitiesError(null);
    setLinkedInIdentities([]);
    setLinkedInIdentitiesError(null);
    setTwitchIdentities([]);
    setTwitchIdentitiesError(null);
    setIrcIdentities([]);
    setIrcIdentitiesError(null);
    setXmppIdentities([]);
    setXmppIdentitiesError(null);
    setGuildedIdentities([]);
    setGuildedIdentitiesError(null);
    setRevoltIdentities([]);
    setRevoltIdentitiesError(null);
    setKeybaseIdentities([]);
    setKeybaseIdentitiesError(null);
    setDiscourseIdentities([]);
    setDiscourseIdentitiesError(null);
    setGitterIdentities([]);
    setGitterIdentitiesError(null);
    setThreemaIdentities([]);
    setThreemaIdentitiesError(null);
    setNostrIdentities([]);
    setNostrIdentitiesError(null);
    setMumbleIdentities([]);
    setMumbleIdentitiesError(null);
    setNextcloudTalkIdentities([]);
    setNextcloudTalkIdentitiesError(null);
    setRocketChatIdentities([]);
    setRocketChatIdentitiesError(null);
    setNtfyIdentities([]);
    setNtfyIdentitiesError(null);
    setGotifyIdentities([]);
    setGotifyIdentitiesError(null);
    setPumbleIdentities([]);
    setPumbleIdentitiesError(null);
    setFlockIdentities([]);
    setFlockIdentitiesError(null);
    setTwistIdentities([]);
    setTwistIdentitiesError(null);
    setDingTalkIdentities([]);
    setDingTalkIdentitiesError(null);
    setZaloIdentities([]);
    setZaloIdentitiesError(null);
    setSlackIdentities([]);
    setSlackIdentitiesError(null);
    resetAgentState();
    setSendStatus(null);
    setSendError(null);
    setSendResult(null);
    setReconnectStatus(null);
    setReconnectError(null);
    setActiveTab("general");
    setExpandedChannel("whatsapp");
  });

  onMount(() => {
    void refreshAll({ force: true });
  });

  createEffect(() => {
    const waitingForQr = hasWhatsAppConnected() && !whatsappConnected();
    const ms = waitingForQr ? 2_000 : 10_000;
    const interval = window.setInterval(() => void refreshAll(), ms);
    onCleanup(() => window.clearInterval(interval));
  });

  const toggleExpand = (channel: string) => {
    setExpandedChannel((prev) => (prev === channel ? null : channel));
  };

  return (
    <div class="w-full max-w-[1080px] mx-auto space-y-6 px-2 sm:px-3">

      {/* ---- Header ---- */}
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <h1 class="text-lg font-bold text-black dark:text-white tracking-tight">Messaging channels</h1>
          <div class="flex items-center gap-2">
            <Button
              variant="outline"
              class="h-8 px-3 text-xs"
              onClick={() => void repairAndReconnect()}
              disabled={props.busy || props.openworkReconnectBusy}
            >
              <RefreshCcw size={14} class={props.openworkReconnectBusy ? "animate-spin" : ""} />
              <span class="ml-1.5">Repair & reconnect</span>
            </Button>
            <Button
              variant="outline"
              class="h-8 px-3 text-xs"
              onClick={() => refreshAll({ force: true })}
              disabled={!serverReady() || refreshing()}
            >
              <RefreshCcw size={14} class={refreshing() ? "animate-spin" : ""} />
              <span class="ml-1.5">Refresh</span>
            </Button>
          </div>
        </div>
        <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          Let people reach your worker through messaging apps. Connect a channel and
          your worker will automatically read and respond to messages.
        </p>
        <div class="mt-1.5 text-[11px] text-gray-500 font-mono break-all">
          Workspace scope: {scopedOpenworkBaseUrl().trim() || props.openworkServerUrl.trim() || "Not set"}
        </div>
        <Show when={reconnectStatus()}>
          {(value) => <div class="mt-1 text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
        </Show>
        <Show when={reconnectError()}>
          {(value) => <div class="mt-1 text-[11px] text-red-12">{value()}</div>}
        </Show>
      </div>

      {/* ---- Not connected to server ---- */}
      <Show when={!serverReady()}>
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-5">
          <div class="text-sm font-semibold text-black dark:text-white">Connect to an OpenWork server</div>
          <div class="mt-1 text-xs text-gray-600 dark:text-gray-400">
            Identities are available when you are connected to an OpenWork host (<code class="text-[11px] font-mono bg-gray-100 px-1 py-0.5 rounded">openwork</code>).
          </div>
        </div>
      </Show>

      <Show when={serverReady()}>
        <Show when={!scopedWorkspaceReady()}>
          <div class="rounded-xl border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">
            Workspace ID is required to manage identities. Reconnect with a workspace URL (for example: <code class="text-[11px]">/w/&lt;workspace-id&gt;</code>) or select a workspace mapped on this host.
          </div>
        </Show>
      </Show>

      <Show when={false}>
      {/* ---- Integrations catalog ---- */}
      <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="text-[13px] font-semibold text-black dark:text-white">Integrations catalog</div>
            <div class="text-[12px] text-gray-600 dark:text-gray-400 mt-0.5">
              One-click setup for supported channels. Others are listed as upcoming adapters.
            </div>
          </div>
          <span class="rounded-md border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-2 py-1 text-[11px] text-gray-600 dark:text-gray-400">
            {MESSAGING_ADAPTER_CATALOG.length} adapters
          </span>
        </div>

        <div class="grid gap-2 sm:grid-cols-3">
          <input
            class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white placeholder:text-gray-500"
            placeholder="Search adapter..."
            value={adapterSearch()}
            onInput={(e) => setAdapterSearch(e.currentTarget.value)}
          />
          <select
            class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white"
            value={adapterCategoryFilter()}
            onChange={(e) => setAdapterCategoryFilter(e.currentTarget.value as AdapterCategory | "All")}
          >
            <option value="All">All categories</option>
            <For each={ADAPTER_CATEGORIES}>
              {(category) => <option value={category}>{category}</option>}
            </For>
          </select>
          <select
            class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white"
            value={adapterStatusFilter()}
            onChange={(e) => setAdapterStatusFilter(e.currentTarget.value as "all" | "implemented" | "connected" | "upcoming")}
          >
            <option value="all">All status</option>
            <option value="implemented">Implemented</option>
            <option value="connected">Connected</option>
            <option value="upcoming">Coming soon</option>
          </select>
        </div>

        <div class="text-[11px] text-gray-600 dark:text-gray-400">
          Showing {filteredCatalogItems().length} of {MESSAGING_ADAPTER_CATALOG.length}.
        </div>
        <Show when={catalogStatus()}>
          {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
        </Show>

        <div class="space-y-3">
          <For each={ADAPTER_CATEGORIES}>
            {(category) => (
              <Show when={catalogItemsForCategory(category).length > 0}>
                <div class="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/40 px-3 py-3">
                  <div class="text-[11px] font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400 mb-2">{category}</div>
                  <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    <For each={catalogItemsForCategory(category)}>
                    {(item) => {
                      const implemented = isAdapterImplemented(item.id);
                      const connected = isAdapterConnected(item.id);
                      const disabled = !implemented || !serverReady() || !scopedWorkspaceReady();
                      return (
                        <button
                          class={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                            connected
                              ? "border-emerald-7/30 bg-emerald-1/20"
                              : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
                          } ${disabled ? "opacity-80 cursor-default" : "hover:bg-gray-50 dark:bg-gray-900/50 cursor-pointer"}`}
                          disabled={disabled}
                          onClick={() => handleAdapterCardClick(item.id)}
                        >
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-[13px] font-medium text-black dark:text-white">{item.label}</span>
                            <span
                              class={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                connected
                                  ? "bg-emerald-1/40 text-emerald-11"
                                  : implemented
                                    ? "bg-blue-2 text-blue-11"
                                    : "bg-gray-3 text-gray-11"
                              }`}
                            >
                              {connected ? "Connected" : implemented ? "Open setup" : "Coming soon"}
                            </span>
                          </div>
                        </button>
                      );
                    }}
                    </For>
                  </div>
                </div>
              </Show>
            )}
          </For>
        </div>
      </div>
      </Show>

      <Show when={serverReady()}>

        <div class="flex items-center gap-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-1">
          <button
            class={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab() === "general"
                ? "bg-white dark:bg-black2 text-white"
                : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:bg-gray-900"
            }`}
            onClick={() => setActiveTab("general")}
          >
            General
          </button>
          <button
            class={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              activeTab() === "advanced"
                ? "bg-white dark:bg-black2 text-white"
                : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:bg-gray-900"
            }`}
            onClick={() => setActiveTab("advanced")}
          >
            Advanced
          </button>
        </div>

        <Show when={activeTab() === "general"}>

        {/* ---- Worker status card ---- */}
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-4 space-y-3.5">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2.5">
              <Show
                when={isWorkerOnline()}
                fallback={
                  <div class="w-2.5 h-2.5 rounded-full bg-gray-8" />
                }
              >
                <div class="w-2.5 h-2.5 rounded-full bg-emerald-9 animate-pulse" />
              </Show>
              <span class="text-[15px] font-semibold text-black dark:text-white">
                {isWorkerOnline() ? "Worker online" : healthError() ? "Worker unavailable" : "Worker offline"}
              </span>
            </div>
            <span
              class={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                isWorkerOnline()
                  ? "border-emerald-7/25 bg-emerald-1/40 text-emerald-11"
                  : healthError()
                    ? "border-red-7/20 bg-red-1/40 text-red-12"
                    : "border-amber-7/25 bg-amber-1/40 text-amber-12"
              }`}
            >
              {statusLabel()}
            </span>
          </div>

          <Show when={healthError()}>
            {(value) => (
              <div class="rounded-lg border border-red-7/20 bg-red-1/30 px-3 py-2 text-xs text-red-12">{value()}</div>
            )}
          </Show>

          <div class="flex gap-3">
            <StatusPill
              label="Channels"
              value={`${connectedChannelCount()} connected`}
              ok={connectedChannelCount() > 0}
            />
            <StatusPill
              label="Messages today"
              value={messagesToday() == null ? "\u2014" : String(messagesToday())}
              ok={(messagesToday() ?? 0) > 0}
            />
            <StatusPill
              label="Last activity"
              value={lastActivityLabel()}
              ok={Boolean(lastActivityAt())}
            />
          </div>
        </div>

        <Show when={true}>
        {/* ---- Available channels ---- */}
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-3">
            <div class="text-[11px] font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider">
              Available channels
            </div>
            <div class="text-[11px] text-gray-500 dark:text-gray-400">
              Click any card to expand setup
            </div>
          </div>

          <div class="grid gap-3 md:grid-cols-2">

            {/* ---- Telegram channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasTelegramConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              {/* Channel header (clickable) */}
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("telegram")}
              >
                <TelegramIcon size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Telegram</span>
                    <Show when={hasTelegramConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Telegram bot in public mode (open inbox) or private mode (pairing code required).
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "telegram" ? "rotate-90" : ""
                  }`}
                />
              </button>

              {/* Expanded section */}
              <Show when={expandedChannel() === "telegram"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={telegramIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>

                  {/* Existing identities */}
                  <Show when={telegramIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={telegramIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"} · {item.access === "private" ? "Private" : "Public"}
                              </div>
                            </div>
                            <div class="flex items-center gap-2 flex-shrink-0">
                              <Button
                                variant="outline"
                                class="h-7 px-2.5 text-[11px]"
                                disabled={telegramSaving() || item.id === "env" || !workspaceId()}
                                onClick={() => void deleteTelegram(item.id)}
                              >
                                Disconnect
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>

                    {/* Connected stats summary */}
                    <div class="flex gap-2.5">
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Status</div>
                        <div class="flex items-center gap-1.5">
                          <div class={`w-1.5 h-1.5 rounded-full ${
                            telegramIdentities().some((i) => i.running) ? "bg-emerald-9" : "bg-gray-8"
                          }`} />
                          <span class={`text-[13px] font-semibold ${
                            telegramIdentities().some((i) => i.running) ? "text-emerald-11" : "text-gray-600 dark:text-gray-400"
                          }`}>
                            {telegramIdentities().some((i) => i.running) ? "Active" : "Stopped"}
                          </span>
                        </div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Identities</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">{telegramIdentities().length} configured</div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Channel</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">
                          {health()?.channels.telegram ? "On" : "Off"}
                        </div>
                      </div>
                    </div>

                    <Show when={telegramStatus()}>
                      {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                    </Show>
                    <Show when={telegramError()}>
                      {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                    </Show>
                  </Show>

                  {/* Add new identity form */}
                  <div class="space-y-2.5">
                    <Show when={telegramIdentities().length === 0}>
                      <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/60 px-3.5 py-3 space-y-2.5">
                        <div class="text-[12px] font-semibold text-black dark:text-white">Quick setup</div>
                        <ol class="space-y-2 text-[12px] text-gray-600 dark:text-gray-400 leading-relaxed">
                          <li class="flex items-start gap-2">
                            <span class="mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border-gray-200 dark:border-gray-800 text-[10px] font-semibold text-white1">1</span>
                            <span>
                              Open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" class="font-medium text-black dark:text-white underline">@BotFather</a> and run <code class="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px]">/newbot</code>.
                            </span>
                          </li>
                          <li class="flex items-start gap-2">
                            <span class="mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border-gray-200 dark:border-gray-800 text-[10px] font-semibold text-white1">2</span>
                            <span>Copy the bot token and paste it below.</span>
                          </li>
                          <li class="flex items-start gap-2">
                            <span class="mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border-gray-200 dark:border-gray-800 text-[10px] font-semibold text-white1">3</span>
                            <span>Choose <span class="font-medium text-black dark:text-white">Public</span> for open inbox or <span class="font-medium text-black dark:text-white">Private</span> to require <code class="rounded bg-gray-100 px-1 py-0.5 font-mono text-[11px]">/pair &lt;code&gt;</code>.</span>
                          </li>
                        </ol>
                      </div>
                    </Show>

                    <div>
                      <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Bot token</label>
                      <input
                        class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                        placeholder="Paste Telegram bot token from @BotFather"
                        type="password"
                        value={telegramToken()}
                        onInput={(e) => setTelegramToken(e.currentTarget.value)}
                      />
                    </div>

                    <label class="flex items-center gap-2 text-xs text-white1">
                      <input
                        type="checkbox"
                        checked={telegramEnabled()}
                        onChange={(e) => setTelegramEnabled(e.currentTarget.checked)}
                      />
                      Enabled
                    </label>

                    <div class="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2 text-[11px] text-gray-600 dark:text-gray-400 leading-relaxed">
                      Public bot: first Telegram chat auto-links. Private bot: requires a pairing code before any messages run tools.
                    </div>

                    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        onClick={() => void upsertTelegram("public")}
                        disabled={telegramSaving() || !workspaceId() || !telegramToken().trim()}
                        class={`flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors ${
                          telegramSaving() || !workspaceId() || !telegramToken().trim()
                            ? "cursor-not-allowed border-gray-5 bg-gray-100 text-gray-500"
                            : "cursor-pointer border-gray-6 bg-white dark:bg-black2 text-white hover:bg-white dark:bg-black1"
                        }`}
                      >
                        <Show
                          when={!telegramSaving()}
                          fallback={
                            <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          }
                        >
                          <Link size={15} />
                        </Show>
                        {telegramSaving() ? "Connecting..." : "Create public bot"}
                      </button>

                      <button
                        onClick={() => void upsertTelegram("private")}
                        disabled={telegramSaving() || !workspaceId() || !telegramToken().trim()}
                        class={`flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                          telegramSaving() || !workspaceId() || !telegramToken().trim()
                            ? "opacity-50 cursor-not-allowed"
                            : "opacity-100 cursor-pointer hover:opacity-90"
                        }`}
                        style={{ background: "#229ED9" }}
                      >
                        <Show
                          when={!telegramSaving()}
                          fallback={
                            <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          }
                        >
                          <Shield size={15} />
                        </Show>
                        {telegramSaving() ? "Connecting..." : "Create private bot"}
                      </button>
                    </div>

                    <Show when={telegramPairingCode()}>
                      {(code) => (
                        <div class="rounded-xl border border-sky-7/25 bg-sky-1/40 px-3.5 py-3 space-y-2">
                          <div class="text-[12px] font-semibold text-sky-11">Private pairing code</div>
                          <div class="rounded-md border border-sky-7/20 bg-sky-2/80 px-3 py-2 font-mono text-[13px] tracking-[0.08em] text-sky-12">
                            {code()}
                          </div>
                          <div class="text-[11px] text-sky-11/90 leading-relaxed">
                            In Telegram, open the chat that should control this worker and send <code class="rounded bg-sky-3/60 px-1 py-0.5 font-mono text-[10px]">/pair {code()}</code>.
                          </div>
                          <div class="flex items-center gap-2">
                            <Button variant="outline" class="h-7 px-2.5 text-[11px]" onClick={() => void copyTelegramPairingCode()}>
                              <Copy size={12} />
                              <span class="ml-1">Copy code</span>
                            </Button>
                            <Button variant="outline" class="h-7 px-2.5 text-[11px]" onClick={() => setTelegramPairingCode(null)}>
                              Hide
                            </Button>
                          </div>
                        </div>
                      )}
                    </Show>

                    <Show when={telegramBotLink()}>
                      {(value) => (
                        <a
                          href={value()}
                          target="_blank"
                          rel="noreferrer"
                          class="inline-flex items-center gap-2 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2 text-[12px] font-medium text-white1 hover:bg-gray-50 dark:bg-gray-900"
                        >
                          <Link size={14} />
                          Open @{telegramBotUsername()} in Telegram
                        </a>
                      )}
                    </Show>

                    <Show when={telegramIdentities().length === 0}>
                      <Show when={telegramStatus()}>
                        {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                      </Show>
                      <Show when={telegramError()}>
                        {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                      </Show>
                    </Show>
                  </div>
                </div>
              </Show>
            </div>

            {/* ---- WhatsApp channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasWhatsAppConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("whatsapp")}
              >
                <WhatsAppIcon size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">WhatsApp</span>
                    <Show when={hasWhatsAppConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    One-click connect. On first setup, scan the QR code shown in the router terminal.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "whatsapp" ? "rotate-90" : ""
                  }`}
                />
              </button>

              <Show when={expandedChannel() === "whatsapp"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={whatsappIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>

                  <Show when={whatsappIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={whatsappIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Waiting for QR / Stopped"}
                              </div>
                            </div>
                            <div class="flex items-center gap-2 flex-shrink-0">
                              <Button
                                variant="outline"
                                class="h-7 px-2.5 text-[11px]"
                                disabled={whatsappSaving() || item.id === "env" || !workspaceId()}
                                onClick={() => void deleteWhatsApp(item.id)}
                              >
                                Disconnect
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>

                    <div class="flex gap-2.5">
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Status</div>
                        <div class="flex items-center gap-1.5">
                          <div class={`w-1.5 h-1.5 rounded-full ${
                            whatsappConnected() ? "bg-emerald-9" : "bg-gray-8"
                          }`} />
                          <span class={`text-[13px] font-semibold ${
                            whatsappConnected() ? "text-emerald-11" : "text-gray-600 dark:text-gray-400"
                          }`}>
                            {whatsappConnected() ? "Active" : "Waiting for scan"}
                          </span>
                        </div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Identities</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">{whatsappIdentities().length} configured</div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Channel</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">
                          {health()?.channels.whatsapp ? "On" : "Off"}
                        </div>
                      </div>
                    </div>
                  </Show>

                  <div class="space-y-2.5">
                    <Show when={whatsappIdentities().length === 0}>
                      <div class="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2 text-[12px] text-gray-600 dark:text-gray-400 leading-relaxed">
                        Click connect to start WhatsApp. QR will appear here (and in router terminal as fallback). Session stays saved after first scan.
                      </div>
                    </Show>

                    <Show when={whatsappQrDataUrl()}>
                      {(qrImage) => (
                        <div class="rounded-lg border border-emerald-7/25 bg-emerald-1/20 px-3 py-3">
                          <div class="text-[11px] font-semibold uppercase tracking-wider text-emerald-11">Scan WhatsApp QR</div>
                          <div class="mt-2 flex justify-center">
                            <img
                              src={qrImage() ?? ""}
                              alt="WhatsApp QR code"
                              class="h-52 w-52 rounded-md border border-gray-200 dark:border-gray-800 bg-white p-1"
                            />
                          </div>
                          <div class="mt-2 text-[11px] text-gray-600 dark:text-gray-400 text-center">
                            {"WhatsApp -> Linked devices -> Link a device"}
                          </div>
                        </div>
                      )}
                    </Show>

                    <label class="flex items-center gap-2 text-xs text-white1">
                      <input
                        type="checkbox"
                        checked={whatsappEnabled()}
                        onChange={(e) => setWhatsAppEnabled(e.currentTarget.checked)}
                      />
                      Enabled
                    </label>

                    <button
                      onClick={() => void upsertWhatsApp()}
                      disabled={whatsappSaving() || !workspaceId()}
                      class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                        whatsappSaving() || !workspaceId()
                          ? "opacity-50 cursor-not-allowed"
                          : "opacity-100 cursor-pointer hover:opacity-90"
                      }`}
                      style={{ background: "#25D366" }}
                    >
                      <Show
                        when={!whatsappSaving()}
                        fallback={
                          <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        }
                      >
                        <MessageCircle size={15} />
                      </Show>
                      {whatsappSaving() ? "Connecting..." : "Connect WhatsApp"}
                    </button>

                    <Show when={whatsappStatus()}>
                      {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                    </Show>
                    <Show when={whatsappError()}>
                      {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                    </Show>
                  </div>
                </div>
              </Show>
            </div>

            {/* ---- Discord channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasDiscordConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("discord")}
              >
                <DiscordIcon size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Discord</span>
                    <Show when={hasDiscordConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect your Discord bot token for channels and DMs.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "discord" ? "rotate-90" : ""
                  }`}
                />
              </button>

              <Show when={expandedChannel() === "discord"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={discordIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>

                  <Show when={discordIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={discordIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <div class="flex items-center gap-2 flex-shrink-0">
                              <Button
                                variant="outline"
                                class="h-7 px-2.5 text-[11px]"
                                disabled={discordSaving() || item.id === "env" || !workspaceId()}
                                onClick={() => void deleteDiscord(item.id)}
                              >
                                Disconnect
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="space-y-2.5">
                    <Show when={discordIdentities().length === 0}>
                      <p class="text-[13px] text-gray-600 dark:text-gray-400 leading-relaxed">
                        Paste your Discord bot token to connect this worker.
                      </p>
                    </Show>
                    <div>
                      <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Bot token</label>
                      <input
                        class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                        placeholder="Discord bot token"
                        type="password"
                        value={discordToken()}
                        onInput={(e) => setDiscordToken(e.currentTarget.value)}
                      />
                    </div>
                    <label class="flex items-center gap-2 text-xs text-white1">
                      <input
                        type="checkbox"
                        checked={discordEnabled()}
                        onChange={(e) => setDiscordEnabled(e.currentTarget.checked)}
                      />
                      Enabled
                    </label>
                    <button
                      onClick={() => void upsertDiscord()}
                      disabled={discordSaving() || !workspaceId() || !discordToken().trim()}
                      class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                        discordSaving() || !workspaceId() || !discordToken().trim()
                          ? "opacity-50 cursor-not-allowed"
                          : "opacity-100 cursor-pointer hover:opacity-90"
                      }`}
                      style={{ background: "#5865F2" }}
                    >
                      <Show
                        when={!discordSaving()}
                        fallback={
                          <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        }
                      >
                        <Link size={15} />
                      </Show>
                      {discordSaving() ? "Connecting..." : "Connect Discord"}
                    </button>
                    <Show when={discordStatus()}>
                      {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                    </Show>
                    <Show when={discordError()}>
                      {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                    </Show>
                  </div>
                </div>
              </Show>
            </div>

            {/* ---- Slack channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasSlackConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              {/* Channel header (clickable) */}
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("slack")}
              >
                <SlackIcon size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Slack</span>
                    <Show when={hasSlackConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Your worker appears as a bot in Slack channels. Team members can message it directly or mention it in threads.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "slack" ? "rotate-90" : ""
                  }`}
                />
              </button>

              {/* Expanded section */}
              <Show when={expandedChannel() === "slack"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={slackIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>

                  {/* Existing identities */}
                  <Show when={slackIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={slackIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <div class="flex items-center gap-2 flex-shrink-0">
                              <Button
                                variant="outline"
                                class="h-7 px-2.5 text-[11px]"
                                disabled={slackSaving() || item.id === "env" || !workspaceId()}
                                onClick={() => void deleteSlack(item.id)}
                              >
                                Disconnect
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>

                    {/* Connected stats summary */}
                    <div class="flex gap-2.5">
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Status</div>
                        <div class="flex items-center gap-1.5">
                          <div class={`w-1.5 h-1.5 rounded-full ${
                            slackIdentities().some((i) => i.running) ? "bg-emerald-9" : "bg-gray-8"
                          }`} />
                          <span class={`text-[13px] font-semibold ${
                            slackIdentities().some((i) => i.running) ? "text-emerald-11" : "text-gray-600 dark:text-gray-400"
                          }`}>
                            {slackIdentities().some((i) => i.running) ? "Active" : "Stopped"}
                          </span>
                        </div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Identities</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">{slackIdentities().length} configured</div>
                      </div>
                      <div class="flex-1 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-3 py-2.5">
                        <div class="text-[11px] text-gray-600 dark:text-gray-400 mb-0.5">Channel</div>
                        <div class="text-[13px] font-semibold text-black dark:text-white">
                          {health()?.channels.slack ? "On" : "Off"}
                        </div>
                      </div>
                    </div>

                    <Show when={slackStatus()}>
                      {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                    </Show>
                    <Show when={slackError()}>
                      {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                    </Show>
                  </Show>

                  {/* Add new identity form */}
                  <div class="space-y-2.5">
                    <Show when={slackIdentities().length === 0}>
                      <p class="text-[13px] text-gray-600 dark:text-gray-400 leading-relaxed">
                        Connect your Slack workspace to let team members interact with this worker in channels and DMs.
                      </p>
                    </Show>

                    <div class="space-y-2">
                      <div>
                        <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Bot token</label>
                        <input
                          class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                          placeholder="xoxb-..."
                          type="password"
                          value={slackBotToken()}
                          onInput={(e) => setSlackBotToken(e.currentTarget.value)}
                        />
                      </div>
                      <div>
                        <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">App token</label>
                        <input
                          class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                          placeholder="xapp-..."
                          type="password"
                          value={slackAppToken()}
                          onInput={(e) => setSlackAppToken(e.currentTarget.value)}
                        />
                      </div>
                    </div>

                    <label class="flex items-center gap-2 text-xs text-white1">
                      <input
                        type="checkbox"
                        checked={slackEnabled()}
                        onChange={(e) => setSlackEnabled(e.currentTarget.checked)}
                      />
                      Enabled
                    </label>

                    <button
                      onClick={() => void upsertSlack()}
                      disabled={slackSaving() || !workspaceId() || !slackBotToken().trim() || !slackAppToken().trim()}
                      class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                        slackSaving() || !workspaceId() || !slackBotToken().trim() || !slackAppToken().trim()
                          ? "opacity-50 cursor-not-allowed"
                          : "opacity-100 cursor-pointer hover:opacity-90"
                      }`}
                      style={{ background: "#4A154B" }}
                    >
                      <Show
                        when={!slackSaving()}
                        fallback={
                          <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        }
                      >
                        <Link size={15} />
                      </Show>
                      {slackSaving() ? "Connecting..." : "Connect Slack"}
                    </button>

                    <Show when={slackIdentities().length === 0}>
                      <Show when={slackStatus()}>
                        {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                      </Show>
                      <Show when={slackError()}>
                        {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                      </Show>
                    </Show>
                  </div>
                </div>
              </Show>
            </div>

            {/* ---- Matrix channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasMatrixConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("matrix")}
              >
                <MatrixIcon size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Matrix</span>
                    <Show when={hasMatrixConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect Matrix homeserver + access token for rooms and direct messages.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "matrix" ? "rotate-90" : ""
                  }`}
                />
              </button>

              <Show when={expandedChannel() === "matrix"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={matrixIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>

                  <Show when={matrixIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={matrixIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <div class="flex items-center gap-2 flex-shrink-0">
                              <Button
                                variant="outline"
                                class="h-7 px-2.5 text-[11px]"
                                disabled={matrixSaving() || item.id === "env" || !workspaceId()}
                                onClick={() => void deleteMatrix(item.id)}
                              >
                                Disconnect
                              </Button>
                            </div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="space-y-2.5">
                    <div>
                      <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Homeserver URL</label>
                      <input
                        class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                        placeholder="https://matrix.org"
                        value={matrixHomeserverUrl()}
                        onInput={(e) => setMatrixHomeserverUrl(e.currentTarget.value)}
                      />
                    </div>
                    <div>
                      <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Access token</label>
                      <input
                        class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                        placeholder="Matrix access token"
                        type="password"
                        value={matrixAccessToken()}
                        onInput={(e) => setMatrixAccessToken(e.currentTarget.value)}
                      />
                    </div>
                    <div>
                      <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">User ID (optional)</label>
                      <input
                        class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm text-black dark:text-white placeholder:text-gray-500"
                        placeholder="@bot:matrix.org"
                        value={matrixUserId()}
                        onInput={(e) => setMatrixUserId(e.currentTarget.value)}
                      />
                    </div>
                    <label class="flex items-center gap-2 text-xs text-white1">
                      <input
                        type="checkbox"
                        checked={matrixEnabled()}
                        onChange={(e) => setMatrixEnabled(e.currentTarget.checked)}
                      />
                      Enabled
                    </label>
                    <button
                      onClick={() => void upsertMatrix()}
                      disabled={matrixSaving() || !workspaceId() || !matrixHomeserverUrl().trim() || !matrixAccessToken().trim()}
                      class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                        matrixSaving() || !workspaceId() || !matrixHomeserverUrl().trim() || !matrixAccessToken().trim()
                          ? "opacity-50 cursor-not-allowed"
                          : "opacity-100 cursor-pointer hover:opacity-90"
                      }`}
                      style={{ background: "#0DBD8B" }}
                    >
                      <Show
                        when={!matrixSaving()}
                        fallback={
                          <div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        }
                      >
                        <Link size={15} />
                      </Show>
                      {matrixSaving() ? "Connecting..." : "Connect Matrix"}
                    </button>
                    <Show when={matrixStatus()}>
                      {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                    </Show>
                    <Show when={matrixError()}>
                      {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                    </Show>
                  </div>
                </div>
              </Show>
            </div>

            {/* ---- Email channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasEmailConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("email")}
              >
                <Mail size={28} class="text-emerald-11" />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Email (IMAP/SMTP)</span>
                    <Show when={hasEmailConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect SMTP for sending and optional IMAP for inbound email replies.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "email" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "email"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={emailIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={emailIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={emailIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={emailSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteEmail(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="SMTP host" value={emailSmtpHost()} onInput={(e) => setEmailSmtpHost(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="SMTP port" value={emailSmtpPort()} onInput={(e) => setEmailSmtpPort(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="SMTP user" value={emailSmtpUser()} onInput={(e) => setEmailSmtpUser(e.currentTarget.value)} />
                    <input type="password" class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="SMTP password" value={emailSmtpPass()} onInput={(e) => setEmailSmtpPass(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm md:col-span-2" placeholder="From address (e.g. bot@yourdomain.com)" value={emailFromAddress()} onInput={(e) => setEmailFromAddress(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="IMAP host (optional)" value={emailImapHost()} onInput={(e) => setEmailImapHost(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="IMAP port (optional)" value={emailImapPort()} onInput={(e) => setEmailImapPort(e.currentTarget.value)} />
                    <input class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="IMAP user (optional)" value={emailImapUser()} onInput={(e) => setEmailImapUser(e.currentTarget.value)} />
                    <input type="password" class="rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="IMAP password (optional)" value={emailImapPass()} onInput={(e) => setEmailImapPass(e.currentTarget.value)} />
                  </div>
                  <div class="flex items-center gap-4 text-xs text-white1">
                    <label class="flex items-center gap-2">
                      <input type="checkbox" checked={emailSmtpSecure()} onChange={(e) => setEmailSmtpSecure(e.currentTarget.checked)} />
                      SMTP secure
                    </label>
                    <label class="flex items-center gap-2">
                      <input type="checkbox" checked={emailImapSecure()} onChange={(e) => setEmailImapSecure(e.currentTarget.checked)} />
                      IMAP secure
                    </label>
                    <label class="flex items-center gap-2">
                      <input type="checkbox" checked={emailEnabled()} onChange={(e) => setEmailEnabled(e.currentTarget.checked)} />
                      Enabled
                    </label>
                  </div>
                  <button
                    onClick={() => void upsertEmail()}
                    disabled={emailSaving() || !workspaceId() || !emailSmtpHost().trim() || !emailSmtpPort().trim() || !emailSmtpUser().trim() || !emailSmtpPass().trim() || !emailFromAddress().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      emailSaving() || !workspaceId() || !emailSmtpHost().trim() || !emailSmtpPort().trim() || !emailSmtpUser().trim() || !emailSmtpPass().trim() || !emailFromAddress().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#0EA5A5" }}
                  >
                    <Show when={!emailSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {emailSaving() ? "Connecting..." : "Connect Email"}
                  </button>
                  <Show when={emailStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={emailError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Signal channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasSignalConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("signal")}
              >
                <MonogramIcon text="SG" bg="#2563EB" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Signal</span>
                    <Show when={hasSignalConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect your signal-cli REST endpoint for one-click Signal messaging.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "signal" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "signal"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={signalIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={signalIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={signalIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={signalSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteSignal(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Signal API endpoint URL (e.g. http://127.0.0.1:8080)"
                    value={signalEndpointUrl()}
                    onInput={(e) => setSignalEndpointUrl(e.currentTarget.value)}
                  />
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Registered signal number (e.g. +15551234567)"
                    value={signalNumber()}
                    onInput={(e) => setSignalNumber(e.currentTarget.value)}
                  />
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    type="password"
                    placeholder="Basic auth token (optional, base64 user:pass)"
                    value={signalAuthToken()}
                    onInput={(e) => setSignalAuthToken(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={signalEnabled()} onChange={(e) => setSignalEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertSignal()}
                    disabled={signalSaving() || !workspaceId() || !signalEndpointUrl().trim() || !signalNumber().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      signalSaving() || !workspaceId() || !signalEndpointUrl().trim() || !signalNumber().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#2563EB" }}
                  >
                    <Show when={!signalSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {signalSaving() ? "Connecting..." : "Connect Signal"}
                  </button>
                  <Show when={signalStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={signalError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Mattermost channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasMattermostConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("mattermost")}
              >
                <MonogramIcon text="MM" bg="#2F8F4E" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Mattermost</span>
                    <Show when={hasMattermostConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect an incoming webhook URL for one-click Mattermost delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "mattermost" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "mattermost"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={mattermostIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={mattermostIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={mattermostIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={mattermostSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteMattermost(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Mattermost incoming webhook URL"
                    value={mattermostWebhookUrl()}
                    onInput={(e) => setMattermostWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={mattermostEnabled()} onChange={(e) => setMattermostEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertMattermost()}
                    disabled={mattermostSaving() || !workspaceId() || !mattermostWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      mattermostSaving() || !workspaceId() || !mattermostWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#2F8F4E" }}
                  >
                    <Show when={!mattermostSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {mattermostSaving() ? "Connecting..." : "Connect Mattermost"}
                  </button>
                  <Show when={mattermostStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={mattermostError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Google Chat channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasGoogleChatConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("googlechat")}
              >
                <MonogramIcon text="GC" bg="#1A73E8" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Google Chat</span>
                    <Show when={hasGoogleChatConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect an incoming webhook URL for one-click Google Chat delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "googlechat" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "googlechat"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={googleChatIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={googleChatIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={googleChatIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={googleChatSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteGoogleChat(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Google Chat incoming webhook URL"
                    value={googleChatWebhookUrl()}
                    onInput={(e) => setGoogleChatWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={googleChatEnabled()} onChange={(e) => setGoogleChatEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertGoogleChat()}
                    disabled={googleChatSaving() || !workspaceId() || !googleChatWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      googleChatSaving() || !workspaceId() || !googleChatWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#1A73E8" }}
                  >
                    <Show when={!googleChatSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {googleChatSaving() ? "Connecting..." : "Connect Google Chat"}
                  </button>
                  <Show when={googleChatStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={googleChatError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Webex channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasWebexConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("webex")}
              >
                <MonogramIcon text="WX" bg="#00A0D1" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Webex</span>
                    <Show when={hasWebexConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect an incoming webhook URL for one-click Webex delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "webex" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "webex"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={webexIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={webexIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={webexIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={webexSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteWebex(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Webex incoming webhook URL"
                    value={webexWebhookUrl()}
                    onInput={(e) => setWebexWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={webexEnabled()} onChange={(e) => setWebexEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertWebex()}
                    disabled={webexSaving() || !workspaceId() || !webexWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      webexSaving() || !workspaceId() || !webexWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#00A0D1" }}
                  >
                    <Show when={!webexSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {webexSaving() ? "Connecting..." : "Connect Webex"}
                  </button>
                  <Show when={webexStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={webexError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Feishu/Lark channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasFeishuConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("feishu")}
              >
                <MonogramIcon text="FL" bg="#00B96B" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Feishu/Lark</span>
                    <Show when={hasFeishuConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a bot webhook URL for one-click Feishu/Lark delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "feishu" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "feishu"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={feishuIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={feishuIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={feishuIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={feishuSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteFeishu(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Feishu/Lark bot webhook URL"
                    value={feishuWebhookUrl()}
                    onInput={(e) => setFeishuWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={feishuEnabled()} onChange={(e) => setFeishuEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertFeishu()}
                    disabled={feishuSaving() || !workspaceId() || !feishuWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      feishuSaving() || !workspaceId() || !feishuWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#00B96B" }}
                  >
                    <Show when={!feishuSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {feishuSaving() ? "Connecting..." : "Connect Feishu/Lark"}
                  </button>
                  <Show when={feishuStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={feishuError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Zulip channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasZulipConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("zulip")}
              >
                <MonogramIcon text="ZU" bg="#6C63FF" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Zulip</span>
                    <Show when={hasZulipConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Zulip webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "zulip" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "zulip"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={zulipIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={zulipIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={zulipIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={zulipSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteZulip(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Zulip webhook URL"
                    value={zulipWebhookUrl()}
                    onInput={(e) => setZulipWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={zulipEnabled()} onChange={(e) => setZulipEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertZulip()}
                    disabled={zulipSaving() || !workspaceId() || !zulipWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      zulipSaving() || !workspaceId() || !zulipWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#6C63FF" }}
                  >
                    <Show when={!zulipSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {zulipSaving() ? "Connecting..." : "Connect Zulip"}
                  </button>
                  <Show when={zulipStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={zulipError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- LINE channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasLineConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("line")}
              >
                <MonogramIcon text="LI" bg="#06C755" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">LINE</span>
                    <Show when={hasLineConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a LINE webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "line" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "line"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={lineIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={lineIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={lineIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={lineSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteLine(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="LINE webhook URL"
                    value={lineWebhookUrl()}
                    onInput={(e) => setLineWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={lineEnabled()} onChange={(e) => setLineEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertLine()}
                    disabled={lineSaving() || !workspaceId() || !lineWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      lineSaving() || !workspaceId() || !lineWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#06C755" }}
                  >
                    <Show when={!lineSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {lineSaving() ? "Connecting..." : "Connect LINE"}
                  </button>
                  <Show when={lineStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={lineError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Viber channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasViberConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("viber")}
              >
                <MonogramIcon text="VI" bg="#7360F2" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Viber</span>
                    <Show when={hasViberConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Viber webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "viber" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "viber"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={viberIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={viberIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={viberIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={viberSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteViber(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Viber webhook URL"
                    value={viberWebhookUrl()}
                    onInput={(e) => setViberWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={viberEnabled()} onChange={(e) => setViberEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertViber()}
                    disabled={viberSaving() || !workspaceId() || !viberWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      viberSaving() || !workspaceId() || !viberWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#7360F2" }}
                  >
                    <Show when={!viberSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {viberSaving() ? "Connecting..." : "Connect Viber"}
                  </button>
                  <Show when={viberStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={viberError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Facebook Messenger channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasFacebookConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("facebook")}
              >
                <MonogramIcon text="FB" bg="#1877F2" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Facebook Messenger</span>
                    <Show when={hasFacebookConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Messenger webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "facebook" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "facebook"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={facebookIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={facebookIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={facebookIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={facebookSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteFacebook(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Facebook Messenger webhook URL"
                    value={facebookWebhookUrl()}
                    onInput={(e) => setFacebookWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={facebookEnabled()} onChange={(e) => setFacebookEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertFacebook()}
                    disabled={facebookSaving() || !workspaceId() || !facebookWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      facebookSaving() || !workspaceId() || !facebookWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#1877F2" }}
                  >
                    <Show when={!facebookSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {facebookSaving() ? "Connecting..." : "Connect Facebook Messenger"}
                  </button>
                  <Show when={facebookStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={facebookError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Mastodon channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasMastodonConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("mastodon")}
              >
                <MonogramIcon text="MA" bg="#6364FF" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Mastodon</span>
                    <Show when={hasMastodonConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Mastodon webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "mastodon" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "mastodon"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={mastodonIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={mastodonIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={mastodonIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={mastodonSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteMastodon(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Mastodon webhook URL"
                    value={mastodonWebhookUrl()}
                    onInput={(e) => setMastodonWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={mastodonEnabled()} onChange={(e) => setMastodonEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertMastodon()}
                    disabled={mastodonSaving() || !workspaceId() || !mastodonWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      mastodonSaving() || !workspaceId() || !mastodonWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#6364FF" }}
                  >
                    <Show when={!mastodonSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {mastodonSaving() ? "Connecting..." : "Connect Mastodon"}
                  </button>
                  <Show when={mastodonStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={mastodonError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Bluesky channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasBlueskyConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("bluesky")}
              >
                <MonogramIcon text="BS" bg="#0284C7" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Bluesky</span>
                    <Show when={hasBlueskyConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Bluesky webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "bluesky" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "bluesky"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={blueskyIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={blueskyIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={blueskyIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={blueskySaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteBluesky(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Bluesky webhook URL"
                    value={blueskyWebhookUrl()}
                    onInput={(e) => setBlueskyWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={blueskyEnabled()} onChange={(e) => setBlueskyEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertBluesky()}
                    disabled={blueskySaving() || !workspaceId() || !blueskyWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      blueskySaving() || !workspaceId() || !blueskyWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#0284C7" }}
                  >
                    <Show when={!blueskySaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {blueskySaving() ? "Connecting..." : "Connect Bluesky"}
                  </button>
                  <Show when={blueskyStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={blueskyError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Reddit channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasRedditConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("reddit")}
              >
                <MonogramIcon text="RD" bg="#F97316" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Reddit</span>
                    <Show when={hasRedditConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Reddit webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "reddit" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "reddit"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={redditIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={redditIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={redditIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={redditSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteReddit(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Reddit webhook URL"
                    value={redditWebhookUrl()}
                    onInput={(e) => setRedditWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={redditEnabled()} onChange={(e) => setRedditEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertReddit()}
                    disabled={redditSaving() || !workspaceId() || !redditWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      redditSaving() || !workspaceId() || !redditWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#F97316" }}
                  >
                    <Show when={!redditSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {redditSaving() ? "Connecting..." : "Connect Reddit"}
                  </button>
                  <Show when={redditStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={redditError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- LinkedIn channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasLinkedInConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("linkedin")}
              >
                <MonogramIcon text="IN" bg="#0A66C2" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">LinkedIn</span>
                    <Show when={hasLinkedInConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a LinkedIn webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "linkedin" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "linkedin"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={linkedinIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={linkedinIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={linkedinIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={linkedinSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteLinkedIn(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="LinkedIn webhook URL"
                    value={linkedinWebhookUrl()}
                    onInput={(e) => setLinkedInWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={linkedinEnabled()} onChange={(e) => setLinkedInEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertLinkedIn()}
                    disabled={linkedinSaving() || !workspaceId() || !linkedinWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      linkedinSaving() || !workspaceId() || !linkedinWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#0A66C2" }}
                  >
                    <Show when={!linkedinSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {linkedinSaving() ? "Connecting..." : "Connect LinkedIn"}
                  </button>
                  <Show when={linkedinStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={linkedinError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Twitch channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasTwitchConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("twitch")}
              >
                <MonogramIcon text="TW" bg="#8B5CF6" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Twitch</span>
                    <Show when={hasTwitchConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect a Twitch webhook URL for one-click delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "twitch" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "twitch"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={twitchIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={twitchIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={twitchIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={twitchSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteTwitch(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Twitch webhook URL"
                    value={twitchWebhookUrl()}
                    onInput={(e) => setTwitchWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={twitchEnabled()} onChange={(e) => setTwitchEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertTwitch()}
                    disabled={twitchSaving() || !workspaceId() || !twitchWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      twitchSaving() || !workspaceId() || !twitchWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#8B5CF6" }}
                  >
                    <Show when={!twitchSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {twitchSaving() ? "Connecting..." : "Connect Twitch"}
                  </button>
                  <Show when={twitchStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={twitchError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- IRC channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasIrcConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("irc")}>
                <MonogramIcon text="IR" bg="#D97706" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">IRC</span>
                    <Show when={hasIrcConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect an IRC webhook URL for one-click delivery.</div>
                </div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "irc" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "irc"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={ircIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={ircIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={ircIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div>
                            </div>
                            <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={ircSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteIrc(item.id)}>Disconnect</Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="IRC webhook URL" value={ircWebhookUrl()} onInput={(e) => setIrcWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={ircEnabled()} onChange={(e) => setIrcEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button onClick={() => void upsertIrc()} disabled={ircSaving() || !workspaceId() || !ircWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${ircSaving() || !workspaceId() || !ircWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#D97706" }}>
                    <Show when={!ircSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>
                    {ircSaving() ? "Connecting..." : "Connect IRC"}
                  </button>
                  <Show when={ircStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={ircError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- XMPP channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasXmppConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("xmpp")}>
                <MonogramIcon text="XM" bg="#0891B2" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">XMPP</span>
                    <Show when={hasXmppConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect an XMPP webhook URL for one-click delivery.</div>
                </div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "xmpp" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "xmpp"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={xmppIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={xmppIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={xmppIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div>
                            </div>
                            <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={xmppSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteXmpp(item.id)}>Disconnect</Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="XMPP webhook URL" value={xmppWebhookUrl()} onInput={(e) => setXmppWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={xmppEnabled()} onChange={(e) => setXmppEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button onClick={() => void upsertXmpp()} disabled={xmppSaving() || !workspaceId() || !xmppWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${xmppSaving() || !workspaceId() || !xmppWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0891B2" }}>
                    <Show when={!xmppSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>
                    {xmppSaving() ? "Connecting..." : "Connect XMPP"}
                  </button>
                  <Show when={xmppStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={xmppError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Guilded channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasGuildedConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("guilded")}>
                <MonogramIcon text="GD" bg="#0284C7" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Guilded</span>
                    <Show when={hasGuildedConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Guilded webhook URL for one-click delivery.</div>
                </div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "guilded" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "guilded"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={guildedIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={guildedIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={guildedIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div>
                            </div>
                            <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={guildedSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteGuilded(item.id)}>Disconnect</Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Guilded webhook URL" value={guildedWebhookUrl()} onInput={(e) => setGuildedWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={guildedEnabled()} onChange={(e) => setGuildedEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button onClick={() => void upsertGuilded()} disabled={guildedSaving() || !workspaceId() || !guildedWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${guildedSaving() || !workspaceId() || !guildedWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0284C7" }}>
                    <Show when={!guildedSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>
                    {guildedSaving() ? "Connecting..." : "Connect Guilded"}
                  </button>
                  <Show when={guildedStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={guildedError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Revolt channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasRevoltConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("revolt")}>
                <MonogramIcon text="RV" bg="#E11D48" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Revolt</span>
                    <Show when={hasRevoltConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Revolt webhook URL for one-click delivery.</div>
                </div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "revolt" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "revolt"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={revoltIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={revoltIdentities().length > 0}><div class="space-y-2"><For each={revoltIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={revoltSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteRevolt(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Revolt webhook URL" value={revoltWebhookUrl()} onInput={(e) => setRevoltWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={revoltEnabled()} onChange={(e) => setRevoltEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertRevolt()} disabled={revoltSaving() || !workspaceId() || !revoltWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${revoltSaving() || !workspaceId() || !revoltWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#E11D48" }}>
                    <Show when={!revoltSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{revoltSaving() ? "Connecting..." : "Connect Revolt"}
                  </button>
                  <Show when={revoltStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={revoltError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Keybase channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasKeybaseConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("keybase")}>
                <MonogramIcon text="KB" bg="#7C3AED" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Keybase</span><Show when={hasKeybaseConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Keybase webhook URL for one-click delivery.</div>
                </div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "keybase" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "keybase"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={keybaseIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={keybaseIdentities().length > 0}><div class="space-y-2"><For each={keybaseIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={keybaseSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteKeybase(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Keybase webhook URL" value={keybaseWebhookUrl()} onInput={(e) => setKeybaseWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={keybaseEnabled()} onChange={(e) => setKeybaseEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertKeybase()} disabled={keybaseSaving() || !workspaceId() || !keybaseWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${keybaseSaving() || !workspaceId() || !keybaseWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#7C3AED" }}>
                    <Show when={!keybaseSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{keybaseSaving() ? "Connecting..." : "Connect Keybase"}
                  </button>
                  <Show when={keybaseStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={keybaseError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Discourse channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasDiscourseConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("discourse")}>
                <MonogramIcon text="DC" bg="#4F46E5" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Discourse</span><Show when={hasDiscourseConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Discourse webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "discourse" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "discourse"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={discourseIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={discourseIdentities().length > 0}><div class="space-y-2"><For each={discourseIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={discourseSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteDiscourse(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Discourse webhook URL" value={discourseWebhookUrl()} onInput={(e) => setDiscourseWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={discourseEnabled()} onChange={(e) => setDiscourseEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertDiscourse()} disabled={discourseSaving() || !workspaceId() || !discourseWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${discourseSaving() || !workspaceId() || !discourseWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#4F46E5" }}>
                    <Show when={!discourseSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{discourseSaving() ? "Connecting..." : "Connect Discourse"}
                  </button>
                  <Show when={discourseStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={discourseError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Gitter channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasGitterConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("gitter")}>
                <MonogramIcon text="GT" bg="#0284C7" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Gitter</span><Show when={hasGitterConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Gitter webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "gitter" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "gitter"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={gitterIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={gitterIdentities().length > 0}><div class="space-y-2"><For each={gitterIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={gitterSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteGitter(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Gitter webhook URL" value={gitterWebhookUrl()} onInput={(e) => setGitterWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={gitterEnabled()} onChange={(e) => setGitterEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertGitter()} disabled={gitterSaving() || !workspaceId() || !gitterWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${gitterSaving() || !workspaceId() || !gitterWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0284C7" }}>
                    <Show when={!gitterSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{gitterSaving() ? "Connecting..." : "Connect Gitter"}
                  </button>
                  <Show when={gitterStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={gitterError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Threema channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasThreemaConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("threema")}>
                <MonogramIcon text="TH" bg="#C026D3" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Threema</span><Show when={hasThreemaConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Threema webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "threema" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "threema"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={threemaIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={threemaIdentities().length > 0}><div class="space-y-2"><For each={threemaIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={threemaSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteThreema(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Threema webhook URL" value={threemaWebhookUrl()} onInput={(e) => setThreemaWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={threemaEnabled()} onChange={(e) => setThreemaEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertThreema()} disabled={threemaSaving() || !workspaceId() || !threemaWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${threemaSaving() || !workspaceId() || !threemaWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#C026D3" }}>
                    <Show when={!threemaSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{threemaSaving() ? "Connecting..." : "Connect Threema"}
                  </button>
                  <Show when={threemaStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={threemaError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Nostr channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasNostrConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("nostr")}>
                <MonogramIcon text="NS" bg="#7C3AED" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Nostr</span><Show when={hasNostrConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Nostr webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "nostr" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "nostr"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={nostrIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={nostrIdentities().length > 0}><div class="space-y-2"><For each={nostrIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={nostrSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteNostr(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Nostr webhook URL" value={nostrWebhookUrl()} onInput={(e) => setNostrWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={nostrEnabled()} onChange={(e) => setNostrEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertNostr()} disabled={nostrSaving() || !workspaceId() || !nostrWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${nostrSaving() || !workspaceId() || !nostrWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#7C3AED" }}>
                    <Show when={!nostrSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{nostrSaving() ? "Connecting..." : "Connect Nostr"}
                  </button>
                  <Show when={nostrStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={nostrError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Mumble channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasMumbleConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("mumble")}>
                <MonogramIcon text="MU" bg="#6D28D9" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Mumble</span><Show when={hasMumbleConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Mumble webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "mumble" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "mumble"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={mumbleIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={mumbleIdentities().length > 0}><div class="space-y-2"><For each={mumbleIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={mumbleSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteMumble(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Mumble webhook URL" value={mumbleWebhookUrl()} onInput={(e) => setMumbleWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={mumbleEnabled()} onChange={(e) => setMumbleEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertMumble()} disabled={mumbleSaving() || !workspaceId() || !mumbleWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${mumbleSaving() || !workspaceId() || !mumbleWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#6D28D9" }}>
                    <Show when={!mumbleSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{mumbleSaving() ? "Connecting..." : "Connect Mumble"}
                  </button>
                  <Show when={mumbleStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={mumbleError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Nextcloud Talk channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasNextcloudTalkConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("nextcloudtalk")}>
                <MonogramIcon text="NC" bg="#0891B2" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Nextcloud Talk</span><Show when={hasNextcloudTalkConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Nextcloud Talk webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "nextcloudtalk" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "nextcloudtalk"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={nextcloudTalkIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={nextcloudTalkIdentities().length > 0}><div class="space-y-2"><For each={nextcloudTalkIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={nextcloudTalkSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteNextcloudTalk(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Nextcloud Talk webhook URL" value={nextcloudTalkWebhookUrl()} onInput={(e) => setNextcloudTalkWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={nextcloudTalkEnabled()} onChange={(e) => setNextcloudTalkEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertNextcloudTalk()} disabled={nextcloudTalkSaving() || !workspaceId() || !nextcloudTalkWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${nextcloudTalkSaving() || !workspaceId() || !nextcloudTalkWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0891B2" }}>
                    <Show when={!nextcloudTalkSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{nextcloudTalkSaving() ? "Connecting..." : "Connect Nextcloud Talk"}
                  </button>
                  <Show when={nextcloudTalkStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={nextcloudTalkError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Rocket.Chat channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasRocketChatConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("rocketchat")}>
                <MonogramIcon text="RC" bg="#D97706" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Rocket.Chat</span><Show when={hasRocketChatConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Rocket.Chat webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "rocketchat" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "rocketchat"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={rocketChatIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={rocketChatIdentities().length > 0}><div class="space-y-2"><For each={rocketChatIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={rocketChatSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteRocketChat(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Rocket.Chat webhook URL" value={rocketChatWebhookUrl()} onInput={(e) => setRocketChatWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={rocketChatEnabled()} onChange={(e) => setRocketChatEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertRocketChat()} disabled={rocketChatSaving() || !workspaceId() || !rocketChatWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${rocketChatSaving() || !workspaceId() || !rocketChatWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#D97706" }}>
                    <Show when={!rocketChatSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{rocketChatSaving() ? "Connecting..." : "Connect Rocket.Chat"}
                  </button>
                  <Show when={rocketChatStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={rocketChatError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Ntfy channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasNtfyConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("ntfy")}>
                <MonogramIcon text="NT" bg="#65A30D" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Ntfy</span><Show when={hasNtfyConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect an Ntfy webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "ntfy" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "ntfy"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={ntfyIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={ntfyIdentities().length > 0}><div class="space-y-2"><For each={ntfyIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={ntfySaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteNtfy(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Ntfy webhook URL" value={ntfyWebhookUrl()} onInput={(e) => setNtfyWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={ntfyEnabled()} onChange={(e) => setNtfyEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertNtfy()} disabled={ntfySaving() || !workspaceId() || !ntfyWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${ntfySaving() || !workspaceId() || !ntfyWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#65A30D" }}>
                    <Show when={!ntfySaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{ntfySaving() ? "Connecting..." : "Connect Ntfy"}
                  </button>
                  <Show when={ntfyStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={ntfyError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Gotify channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasGotifyConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("gotify")}>
                <MonogramIcon text="GO" bg="#EA580C" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Gotify</span><Show when={hasGotifyConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Gotify webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "gotify" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "gotify"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={gotifyIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={gotifyIdentities().length > 0}><div class="space-y-2"><For each={gotifyIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={gotifySaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteGotify(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Gotify webhook URL" value={gotifyWebhookUrl()} onInput={(e) => setGotifyWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={gotifyEnabled()} onChange={(e) => setGotifyEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertGotify()} disabled={gotifySaving() || !workspaceId() || !gotifyWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${gotifySaving() || !workspaceId() || !gotifyWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#EA580C" }}>
                    <Show when={!gotifySaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{gotifySaving() ? "Connecting..." : "Connect Gotify"}
                  </button>
                  <Show when={gotifyStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={gotifyError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Pumble channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasPumbleConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("pumble")}>
                <MonogramIcon text="PU" bg="#2563EB" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Pumble</span><Show when={hasPumbleConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Pumble webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "pumble" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "pumble"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={pumbleIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={pumbleIdentities().length > 0}><div class="space-y-2"><For each={pumbleIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={pumbleSaving() || item.id === "env" || !workspaceId()} onClick={() => void deletePumble(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Pumble webhook URL" value={pumbleWebhookUrl()} onInput={(e) => setPumbleWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={pumbleEnabled()} onChange={(e) => setPumbleEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertPumble()} disabled={pumbleSaving() || !workspaceId() || !pumbleWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${pumbleSaving() || !workspaceId() || !pumbleWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#2563EB" }}>
                    <Show when={!pumbleSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{pumbleSaving() ? "Connecting..." : "Connect Pumble"}
                  </button>
                  <Show when={pumbleStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={pumbleError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Flock channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasFlockConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("flock")}>
                <MonogramIcon text="FK" bg="#0D9488" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Flock</span><Show when={hasFlockConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Flock webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "flock" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "flock"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={flockIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={flockIdentities().length > 0}><div class="space-y-2"><For each={flockIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={flockSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteFlock(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Flock webhook URL" value={flockWebhookUrl()} onInput={(e) => setFlockWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={flockEnabled()} onChange={(e) => setFlockEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertFlock()} disabled={flockSaving() || !workspaceId() || !flockWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${flockSaving() || !workspaceId() || !flockWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0D9488" }}>
                    <Show when={!flockSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{flockSaving() ? "Connecting..." : "Connect Flock"}
                  </button>
                  <Show when={flockStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={flockError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Twist channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasTwistConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("twist")}>
                <MonogramIcon text="TW" bg="#0284C7" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Twist</span><Show when={hasTwistConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Twist webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "twist" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "twist"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={twistIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={twistIdentities().length > 0}><div class="space-y-2"><For each={twistIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={twistSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteTwist(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Twist webhook URL" value={twistWebhookUrl()} onInput={(e) => setTwistWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={twistEnabled()} onChange={(e) => setTwistEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertTwist()} disabled={twistSaving() || !workspaceId() || !twistWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${twistSaving() || !workspaceId() || !twistWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#0284C7" }}>
                    <Show when={!twistSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{twistSaving() ? "Connecting..." : "Connect Twist"}
                  </button>
                  <Show when={twistStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={twistError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- DingTalk channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasDingTalkConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("dingtalk")}>
                <MonogramIcon text="DT" bg="#E11D48" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">DingTalk</span><Show when={hasDingTalkConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a DingTalk webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "dingtalk" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "dingtalk"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={dingtalkIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={dingtalkIdentities().length > 0}><div class="space-y-2"><For each={dingtalkIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={dingtalkSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteDingTalk(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="DingTalk webhook URL" value={dingtalkWebhookUrl()} onInput={(e) => setDingTalkWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={dingtalkEnabled()} onChange={(e) => setDingTalkEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertDingTalk()} disabled={dingtalkSaving() || !workspaceId() || !dingtalkWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${dingtalkSaving() || !workspaceId() || !dingtalkWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#E11D48" }}>
                    <Show when={!dingtalkSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{dingtalkSaving() ? "Connecting..." : "Connect DingTalk"}
                  </button>
                  <Show when={dingtalkStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={dingtalkError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Zalo channel card ---- */}
            <div class={`rounded-xl border overflow-hidden transition-colors ${hasZaloConnected() ? "border-emerald-7/30 bg-emerald-1/20" : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"}`}>
              <button class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors" onClick={() => toggleExpand("zalo")}>
                <MonogramIcon text="ZA" bg="#7C3AED" size={28} />
                <div class="flex-1 min-w-0"><div class="flex items-center gap-2"><span class="text-[15px] font-semibold text-black dark:text-white">Zalo</span><Show when={hasZaloConnected()}><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">Connected</span></Show></div><div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">Connect a Zalo webhook URL for one-click delivery.</div></div>
                <ChevronRight size={16} class={`text-gray-500 transition-transform flex-shrink-0 ${expandedChannel() === "zalo" ? "rotate-90" : ""}`} />
              </button>
              <Show when={expandedChannel() === "zalo"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={zaloIdentitiesError()}>{(value) => <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>}</Show>
                  <Show when={zaloIdentities().length > 0}><div class="space-y-2"><For each={zaloIdentities()}>{(item) => (
                    <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                      <div class="min-w-0"><div class="flex items-center gap-2"><div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} /><span class="text-[13px] font-semibold text-black dark:text-white truncate"><span class="font-mono text-[12px]">{item.id}</span></span></div><div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">{item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}</div></div>
                      <Button variant="outline" class="h-7 px-2.5 text-[11px]" disabled={zaloSaving() || item.id === "env" || !workspaceId()} onClick={() => void deleteZalo(item.id)}>Disconnect</Button>
                    </div>
                  )}</For></div></Show>
                  <input class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm" placeholder="Zalo webhook URL" value={zaloWebhookUrl()} onInput={(e) => setZaloWebhookUrl(e.currentTarget.value)} />
                  <label class="flex items-center gap-2 text-xs text-white1"><input type="checkbox" checked={zaloEnabled()} onChange={(e) => setZaloEnabled(e.currentTarget.checked)} />Enabled</label>
                  <button onClick={() => void upsertZalo()} disabled={zaloSaving() || !workspaceId() || !zaloWebhookUrl().trim()} class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${zaloSaving() || !workspaceId() || !zaloWebhookUrl().trim() ? "opacity-50 cursor-not-allowed" : "opacity-100 cursor-pointer hover:opacity-90"}`} style={{ background: "#7C3AED" }}>
                    <Show when={!zaloSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}><Link size={15} /></Show>{zaloSaving() ? "Connecting..." : "Connect Zalo"}
                  </button>
                  <Show when={zaloStatus()}>{(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}</Show>
                  <Show when={zaloError()}>{(value) => <div class="text-[11px] text-red-12">{value()}</div>}</Show>
                </div>
              </Show>
            </div>

            {/* ---- Webhooks channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasTeamsConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("teams")}
              >
                <MonogramIcon text="MS" bg="#5B2C83" size={28} />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Microsoft Teams</span>
                    <Show when={hasTeamsConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Connect an incoming webhook URL for one-click Teams delivery.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "teams" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "teams"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={teamsIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={teamsIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={teamsIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={teamsSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteTeams(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Teams incoming webhook URL"
                    value={teamsWebhookUrl()}
                    onInput={(e) => setTeamsWebhookUrl(e.currentTarget.value)}
                  />
                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={teamsEnabled()} onChange={(e) => setTeamsEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>
                  <button
                    onClick={() => void upsertTeams()}
                    disabled={teamsSaving() || !workspaceId() || !teamsWebhookUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      teamsSaving() || !workspaceId() || !teamsWebhookUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#5B2C83" }}
                  >
                    <Show when={!teamsSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {teamsSaving() ? "Connecting..." : "Connect Teams"}
                  </button>
                  <Show when={teamsStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={teamsError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>

            {/* ---- Webhooks channel card ---- */}
            <div
              class={`rounded-xl border overflow-hidden transition-colors ${
                hasWebhooksConnected()
                  ? "border-emerald-7/30 bg-emerald-1/20"
                  : "border-gray-200 dark:border-gray-800 bg-white dark:bg-black"
              }`}
            >
              <button
                class="w-full flex items-center gap-3.5 px-4 py-3.5 text-left hover:bg-gray-50 dark:bg-gray-900/50 transition-colors"
                onClick={() => toggleExpand("webhooks")}
              >
                <Link size={28} class="text-emerald-11" />
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[15px] font-semibold text-black dark:text-white">Webhooks</span>
                    <Show when={hasWebhooksConnected()}>
                      <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-1/40 text-emerald-11">
                        Connected
                      </span>
                    </Show>
                  </div>
                  <div class="text-[13px] text-gray-600 dark:text-gray-400 mt-0.5 leading-snug">
                    Send outbound messages to your custom HTTP endpoint.
                  </div>
                </div>
                <ChevronRight
                  size={16}
                  class={`text-gray-500 transition-transform flex-shrink-0 ${
                    expandedChannel() === "webhooks" ? "rotate-90" : ""
                  }`}
                />
              </button>
              <Show when={expandedChannel() === "webhooks"}>
                <div class="border-t border-gray-200 dark:border-gray-800 px-4 py-4 space-y-3 animate-[fadeUp_0.2s_ease-out]">
                  <Show when={webhooksIdentitiesError()}>
                    {(value) => (
                      <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">{value()}</div>
                    )}
                  </Show>
                  <Show when={webhooksIdentities().length > 0}>
                    <div class="space-y-2">
                      <For each={webhooksIdentities()}>
                        {(item) => (
                          <div class="flex items-center justify-between gap-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5">
                            <div class="min-w-0">
                              <div class="flex items-center gap-2">
                                <div class={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${item.running ? "bg-emerald-9" : "bg-gray-8"}`} />
                                <span class="text-[13px] font-semibold text-black dark:text-white truncate">
                                  <span class="font-mono text-[12px]">{item.id}</span>
                                </span>
                              </div>
                              <div class="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 pl-3.5">
                                {item.enabled ? "Enabled" : "Disabled"} · {item.running ? "Running" : "Stopped"}
                              </div>
                            </div>
                            <Button
                              variant="outline"
                              class="h-7 px-2.5 text-[11px]"
                              disabled={webhooksSaving() || item.id === "env" || !workspaceId()}
                              onClick={() => void deleteWebhooks(item.id)}
                            >
                              Disconnect
                            </Button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>

                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Webhook endpoint URL (https://...)"
                    value={webhooksEndpointUrl()}
                    onInput={(e) => setWebhooksEndpointUrl(e.currentTarget.value)}
                  />
                  <input
                    class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-sm"
                    placeholder="Authorization header value (optional)"
                    value={webhooksAuthHeader()}
                    onInput={(e) => setWebhooksAuthHeader(e.currentTarget.value)}
                  />

                  <label class="flex items-center gap-2 text-xs text-white1">
                    <input type="checkbox" checked={webhooksEnabled()} onChange={(e) => setWebhooksEnabled(e.currentTarget.checked)} />
                    Enabled
                  </label>

                  <button
                    onClick={() => void upsertWebhooks()}
                    disabled={webhooksSaving() || !workspaceId() || !webhooksEndpointUrl().trim()}
                    class={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white border-none transition-opacity ${
                      webhooksSaving() || !workspaceId() || !webhooksEndpointUrl().trim()
                        ? "opacity-50 cursor-not-allowed"
                        : "opacity-100 cursor-pointer hover:opacity-90"
                    }`}
                    style={{ background: "#0B84F3" }}
                  >
                    <Show when={!webhooksSaving()} fallback={<div class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />}>
                      <Link size={15} />
                    </Show>
                    {webhooksSaving() ? "Connecting..." : "Connect Webhooks"}
                  </button>
                  <Show when={webhooksStatus()}>
                    {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
                  </Show>
                  <Show when={webhooksError()}>
                    {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
                  </Show>
                </div>
              </Show>
            </div>
          </div>
        </div>
        </Show>

        </Show>

        <Show when={activeTab() === "advanced"}>

        {/* ---- Message routing ---- */}
        <div>
          <div class="text-[11px] font-semibold text-gray-600 dark:text-gray-400 uppercase tracking-wider mb-2">
            Message routing
          </div>
          <p class="text-[13px] text-gray-600 dark:text-gray-400 leading-relaxed mb-3">
            Control which conversations go to which workspace folder. Messages are
            routed to the worker's default folder unless you set up rules here.
          </p>

          <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-4 py-3.5 space-y-3">
            <div class="flex items-center gap-2">
              <Shield size={16} class="text-gray-600 dark:text-gray-400" />
              <span class="text-[13px] font-medium text-white1">Default routing</span>
            </div>
            <div class="flex items-center gap-2 pl-6">
              <span class="rounded-md border-gray-200 dark:border-gray-800 px-2.5 py-1 text-[12px] font-medium text-white1">
                All channels
              </span>
              <ArrowRight size={14} class="text-gray-500" />
              <span class="rounded-md bg-dls-accent/10 px-2.5 py-1 text-[12px] font-medium text-dls-accent">
                {defaultRoutingDirectory()}
              </span>
            </div>
          </div>

          <div class="text-xs text-gray-600 dark:text-gray-400 mt-2.5">
            Advanced: reply with <code class="text-[11px] font-mono bg-gray-100 px-1 py-0.5 rounded">/dir &lt;path&gt;</code> in Slack/Telegram/WhatsApp to override the directory for a specific chat (limited to this workspace root).
          </div>
        </div>

        {/* ---- Messaging agent behavior ---- */}
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div class="text-[13px] font-semibold text-black dark:text-white">Messaging agent behavior</div>
              <div class="text-[12px] text-gray-600 dark:text-gray-400 mt-0.5">
                One file per workspace. Add optional first line <code class="font-mono">@agent &lt;id&gt;</code> to route via a specific OpenCode agent.
              </div>
            </div>
            <span class="rounded-md border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/50 px-2 py-1 text-[11px] font-mono text-gray-600 dark:text-gray-400">
              {OPENCODE_ROUTER_AGENT_FILE_PATH}
            </span>
          </div>

          <Show when={workspaceAgentStatus()}>
            {(value) => (
              <div class="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/40 px-3 py-2 text-[11px] text-gray-600 dark:text-gray-400">
                Active scope: workspace · status: {value().loaded ? "loaded" : "missing"} · selected agent: {value().selected || "(none)"}
              </div>
            )}
          </Show>

          <Show when={agentLoading()}>
            <div class="text-[11px] text-gray-600 dark:text-gray-400">Loading agent file…</div>
          </Show>

          <Show when={!agentExists() && !agentLoading()}>
            <div class="rounded-lg border border-amber-7/20 bg-amber-1/30 px-3 py-2 text-xs text-amber-12">
              Agent file not found in this workspace yet.
            </div>
          </Show>

          <textarea
            class="min-h-[220px] w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2.5 text-[13px] font-mono text-black dark:text-white placeholder:text-gray-500"
            placeholder="Add messaging behavior instructions for opencodeRouter here..."
            value={agentDraft()}
            onInput={(e) => setAgentDraft(e.currentTarget.value)}
          />

          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              class="h-8 px-3 text-xs"
              onClick={() => void loadAgentFile()}
              disabled={agentLoading() || !workspaceId()}
            >
              Reload
            </Button>
            <Show when={!agentExists()}>
              <Button
                variant="outline"
                class="h-8 px-3 text-xs"
                onClick={() => void createDefaultAgentFile()}
                disabled={agentSaving() || !workspaceId()}
              >
                Create default file
              </Button>
            </Show>
            <Button
              variant="secondary"
              class="h-8 px-3 text-xs"
              onClick={() => void saveAgentFile()}
              disabled={agentSaving() || !workspaceId() || !agentDirty()}
            >
              {agentSaving() ? "Saving..." : "Save behavior"}
            </Button>
            <Show when={agentDirty() && !agentSaving()}>
              <span class="text-[11px] text-gray-600 dark:text-gray-400">Unsaved changes</span>
            </Show>
          </div>

          <Show when={agentStatus()}>
            {(value) => <div class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</div>}
          </Show>
          <Show when={agentError()}>
            {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
          </Show>
        </div>

        {/* ---- Outbound send test ---- */}
        <div class="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-black p-4 space-y-3">
          <div>
            <div class="text-[13px] font-semibold text-black dark:text-white">Send test message</div>
            <div class="text-[12px] text-gray-600 dark:text-gray-400 mt-0.5">
              Validate outbound wiring. Use a peer ID for direct send, or leave peer ID empty to fan out by bindings in a directory.
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <div>
              <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Channel</label>
              <select
                class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white"
                value={sendChannel()}
                onChange={(e) =>
                  setSendChannel(
                    e.currentTarget.value === "slack"
                      ? "slack"
                      : e.currentTarget.value === "zalo"
                        ? "zalo"
                      : e.currentTarget.value === "dingtalk"
                        ? "dingtalk"
                      : e.currentTarget.value === "twist"
                        ? "twist"
                      : e.currentTarget.value === "flock"
                        ? "flock"
                      : e.currentTarget.value === "pumble"
                        ? "pumble"
                      : e.currentTarget.value === "gotify"
                        ? "gotify"
                      : e.currentTarget.value === "ntfy"
                        ? "ntfy"
                      : e.currentTarget.value === "rocketchat"
                        ? "rocketchat"
                      : e.currentTarget.value === "nextcloudtalk"
                        ? "nextcloudtalk"
                      : e.currentTarget.value === "mumble"
                        ? "mumble"
                      : e.currentTarget.value === "nostr"
                        ? "nostr"
                      : e.currentTarget.value === "threema"
                        ? "threema"
                      : e.currentTarget.value === "gitter"
                        ? "gitter"
                      : e.currentTarget.value === "discourse"
                        ? "discourse"
                      : e.currentTarget.value === "keybase"
                        ? "keybase"
                      : e.currentTarget.value === "revolt"
                        ? "revolt"
                      : e.currentTarget.value === "guilded"
                        ? "guilded"
                      : e.currentTarget.value === "xmpp"
                        ? "xmpp"
                      : e.currentTarget.value === "irc"
                        ? "irc"
                      : e.currentTarget.value === "twitch"
                        ? "twitch"
                      : e.currentTarget.value === "linkedin"
                        ? "linkedin"
                      : e.currentTarget.value === "reddit"
                        ? "reddit"
                      : e.currentTarget.value === "bluesky"
                        ? "bluesky"
                      : e.currentTarget.value === "mastodon"
                        ? "mastodon"
                      : e.currentTarget.value === "facebook"
                        ? "facebook"
                      : e.currentTarget.value === "viber"
                        ? "viber"
                      : e.currentTarget.value === "line"
                        ? "line"
                      : e.currentTarget.value === "zulip"
                        ? "zulip"
                      : e.currentTarget.value === "feishu"
                        ? "feishu"
                      : e.currentTarget.value === "webex"
                        ? "webex"
                      : e.currentTarget.value === "googlechat"
                        ? "googlechat"
                      : e.currentTarget.value === "mattermost"
                        ? "mattermost"
                      : e.currentTarget.value === "teams"
                        ? "teams"
                      : e.currentTarget.value === "signal"
                        ? "signal"
                      : e.currentTarget.value === "webhooks"
                        ? "webhooks"
                      : e.currentTarget.value === "matrix"
                        ? "matrix"
                      : e.currentTarget.value === "email"
                        ? "email"
                      : e.currentTarget.value === "discord"
                        ? "discord"
                      : e.currentTarget.value === "whatsapp"
                        ? "whatsapp"
                        : "telegram",
                  )
                }
              >
                <option value="telegram">Telegram</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="discord">Discord</option>
                <option value="matrix">Matrix</option>
                <option value="email">Email</option>
                <option value="webhooks">Webhooks</option>
                <option value="signal">Signal</option>
                <option value="teams">Microsoft Teams</option>
                <option value="mattermost">Mattermost</option>
                <option value="googlechat">Google Chat</option>
                <option value="webex">Webex</option>
                <option value="feishu">Feishu/Lark</option>
                <option value="zulip">Zulip</option>
                <option value="line">LINE</option>
                <option value="viber">Viber</option>
                <option value="facebook">Facebook Messenger</option>
                <option value="mastodon">Mastodon</option>
                <option value="bluesky">Bluesky</option>
                <option value="reddit">Reddit</option>
                <option value="linkedin">LinkedIn</option>
                <option value="twitch">Twitch</option>
                <option value="irc">IRC</option>
                <option value="xmpp">XMPP</option>
                <option value="guilded">Guilded</option>
                <option value="revolt">Revolt</option>
                <option value="keybase">Keybase</option>
                <option value="discourse">Discourse</option>
                <option value="gitter">Gitter</option>
                <option value="threema">Threema</option>
                <option value="nostr">Nostr</option>
                <option value="mumble">Mumble</option>
                <option value="nextcloudtalk">Nextcloud Talk</option>
                <option value="rocketchat">Rocket.Chat</option>
                <option value="ntfy">Ntfy</option>
                <option value="gotify">Gotify</option>
                <option value="pumble">Pumble</option>
                <option value="flock">Flock</option>
                <option value="twist">Twist</option>
                <option value="dingtalk">DingTalk</option>
                <option value="zalo">Zalo</option>
                <option value="slack">Slack</option>
              </select>
            </div>
            <div>
              <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Peer ID (optional)</label>
              <input
                class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white placeholder:text-gray-500"
                placeholder={
                  sendChannel() === "telegram"
                    ? "Telegram chat id (e.g. 123456789)"
                    : sendChannel() === "whatsapp"
                      ? "WhatsApp peer id (e.g. 919999999999@s.whatsapp.net)"
                      : sendChannel() === "discord"
                        ? "Discord channel id (e.g. 123456789012345678)"
                        : sendChannel() === "matrix"
                          ? "Matrix room id (e.g. !room:matrix.org)"
                        : sendChannel() === "email"
                          ? "Email address (e.g. user@example.com)"
                        : sendChannel() === "webhooks"
                          ? "Destination key/id (optional)"
                        : sendChannel() === "signal"
                          ? "Signal number (e.g. +15551234567)"
                        : sendChannel() === "teams"
                          ? "Optional destination key"
                        : sendChannel() === "mattermost"
                          ? "Optional destination key"
                        : sendChannel() === "googlechat"
                          ? "Optional destination key"
                        : sendChannel() === "webex"
                          ? "Optional destination key"
                        : sendChannel() === "feishu"
                          ? "Optional destination key"
                        : sendChannel() === "zulip"
                          ? "Optional destination key"
                        : sendChannel() === "line"
                          ? "Optional destination key"
                        : sendChannel() === "viber"
                          ? "Optional destination key"
                        : sendChannel() === "facebook"
                          ? "Optional destination key"
                        : sendChannel() === "mastodon"
                          ? "Optional destination key"
                        : sendChannel() === "bluesky"
                          ? "Optional destination key"
                        : sendChannel() === "reddit"
                          ? "Optional destination key"
                        : sendChannel() === "linkedin"
                          ? "Optional destination key"
                        : sendChannel() === "twitch"
                          ? "Optional destination key"
                        : sendChannel() === "irc"
                          ? "Optional destination key"
                        : sendChannel() === "xmpp"
                          ? "Optional destination key"
                        : sendChannel() === "guilded"
                          ? "Optional destination key"
                        : sendChannel() === "revolt"
                          ? "Optional destination key"
                        : sendChannel() === "keybase"
                          ? "Optional destination key"
                        : sendChannel() === "discourse"
                          ? "Optional destination key"
                        : sendChannel() === "gitter"
                          ? "Optional destination key"
                        : sendChannel() === "threema"
                          ? "Optional destination key"
                        : sendChannel() === "nostr"
                          ? "Optional destination key"
                        : sendChannel() === "mumble"
                          ? "Optional destination key"
                        : sendChannel() === "nextcloudtalk"
                          ? "Optional destination key"
                        : sendChannel() === "rocketchat"
                          ? "Optional destination key"
                        : sendChannel() === "ntfy"
                          ? "Optional destination key"
                        : sendChannel() === "gotify"
                          ? "Optional destination key"
                        : sendChannel() === "pumble"
                          ? "Optional destination key"
                        : sendChannel() === "flock"
                          ? "Optional destination key"
                        : sendChannel() === "twist"
                          ? "Optional destination key"
                        : sendChannel() === "dingtalk"
                          ? "Optional destination key"
                        : sendChannel() === "zalo"
                          ? "Optional destination key"
                      : "Slack peer id (e.g. D12345678|thread_ts)"
                }
                value={sendPeerId()}
                onInput={(e) => setSendPeerId(e.currentTarget.value)}
              />
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <div>
              <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Directory (optional)</label>
              <input
                class="w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white placeholder:text-gray-500"
                placeholder={defaultRoutingDirectory()}
                value={sendDirectory()}
                onInput={(e) => setSendDirectory(e.currentTarget.value)}
              />
            </div>
            <div class="flex items-end pb-1">
              <label class="flex items-center gap-2 text-xs text-white1">
                <input
                  type="checkbox"
                  checked={sendAutoBind()}
                  onChange={(e) => setSendAutoBind(e.currentTarget.checked)}
                />
                Auto-bind peer to directory on direct send
              </label>
            </div>
          </div>

          <div>
            <label class="text-[12px] text-gray-600 dark:text-gray-400 block mb-1">Message</label>
            <textarea
              class="min-h-[90px] w-full rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-black px-3 py-2 text-sm text-black dark:text-white placeholder:text-gray-500"
              placeholder="Test message content"
              value={sendText()}
              onInput={(e) => setSendText(e.currentTarget.value)}
            />
          </div>

          <div class="flex items-center gap-2">
            <Button
              variant="secondary"
              class="h-8 px-3 text-xs"
              onClick={() => void sendTestMessage()}
              disabled={sendBusy() || !workspaceId() || !sendText().trim()}
            >
              {sendBusy() ? "Sending..." : "Send test message"}
            </Button>
            <Show when={sendStatus()}>
              {(value) => <span class="text-[11px] text-gray-600 dark:text-gray-400">{value()}</span>}
            </Show>
          </div>

          <Show when={sendError()}>
            {(value) => <div class="text-[11px] text-red-12">{value()}</div>}
          </Show>
          <Show when={sendResult()}>
            {(value) => (
              <div class="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900/40 px-3 py-2 text-[11px] text-gray-600 dark:text-gray-400 font-mono space-y-1">
                <div>
                  sent={value().sent} attempted={value().attempted}
                  <Show when={value().failures?.length}>
                    {(failures) => ` failures=${failures()}`}
                  </Show>
                  <Show when={value().reason?.trim()}>
                    {(reason) => ` reason=${reason()}`}
                  </Show>
                </div>
                <Show when={value().failures?.length}>
                  <For each={value().failures ?? []}>
                    {(failure) => (
                      <div class="text-red-11">
                        {failure.identityId}/{failure.peerId}: {failure.error}
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            )}
          </Show>
        </div>

        </Show>

      </Show>
    </div>
  );
}
