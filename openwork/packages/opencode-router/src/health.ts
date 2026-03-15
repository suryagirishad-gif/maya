import http from "node:http";

import type { Logger } from "pino";

import type { OutboundMessagePart, PartDeliveryResult } from "./media.js";

export type HealthSnapshot = {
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

export type GroupsConfigResult = {
  groupsEnabled: boolean;
};

export type TelegramIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
  access?: "public" | "private";
  pairingRequired?: boolean;
};

export type SlackIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type WhatsAppIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
  connected?: boolean;
  qrCode?: string;
};

export type DiscordIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type MatrixIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type EmailIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type WebhooksIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type SignalIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type TeamsIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type MattermostIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type GoogleChatIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type WebexIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type FeishuIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type ZulipIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type LineIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type ViberIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type FacebookIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type MastodonIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type BlueskyIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type RedditIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type LinkedInIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type TwitchIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type IrcIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type XmppIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type GuildedIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type RevoltIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type KeybaseIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type DiscourseIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type GitterIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type ThreemaIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type NostrIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type MumbleIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type NextcloudTalkIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};

export type RocketChatIdentityItem = {
  id: string;
  enabled: boolean;
  running: boolean;
};
export type NtfyIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type GotifyIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type PumbleIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type FlockIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type TwistIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type DingTalkIdentityItem = { id: string; enabled: boolean; running: boolean; };
export type ZaloIdentityItem = { id: string; enabled: boolean; running: boolean; };

export type TelegramIdentitiesResult = {
  items: TelegramIdentityItem[];
};

export type SlackIdentitiesResult = {
  items: SlackIdentityItem[];
};

export type WhatsAppIdentitiesResult = {
  items: WhatsAppIdentityItem[];
};

export type DiscordIdentitiesResult = {
  items: DiscordIdentityItem[];
};

export type MatrixIdentitiesResult = {
  items: MatrixIdentityItem[];
};

export type EmailIdentitiesResult = {
  items: EmailIdentityItem[];
};

export type WebhooksIdentitiesResult = {
  items: WebhooksIdentityItem[];
};

export type SignalIdentitiesResult = {
  items: SignalIdentityItem[];
};

export type TeamsIdentitiesResult = {
  items: TeamsIdentityItem[];
};

export type MattermostIdentitiesResult = {
  items: MattermostIdentityItem[];
};

export type GoogleChatIdentitiesResult = {
  items: GoogleChatIdentityItem[];
};

export type WebexIdentitiesResult = {
  items: WebexIdentityItem[];
};

export type FeishuIdentitiesResult = {
  items: FeishuIdentityItem[];
};

export type ZulipIdentitiesResult = {
  items: ZulipIdentityItem[];
};

export type LineIdentitiesResult = {
  items: LineIdentityItem[];
};

export type ViberIdentitiesResult = {
  items: ViberIdentityItem[];
};

export type FacebookIdentitiesResult = {
  items: FacebookIdentityItem[];
};

export type MastodonIdentitiesResult = {
  items: MastodonIdentityItem[];
};

export type BlueskyIdentitiesResult = {
  items: BlueskyIdentityItem[];
};

export type RedditIdentitiesResult = {
  items: RedditIdentityItem[];
};

export type LinkedInIdentitiesResult = {
  items: LinkedInIdentityItem[];
};

export type TwitchIdentitiesResult = {
  items: TwitchIdentityItem[];
};

export type IrcIdentitiesResult = {
  items: IrcIdentityItem[];
};

export type XmppIdentitiesResult = {
  items: XmppIdentityItem[];
};

export type GuildedIdentitiesResult = {
  items: GuildedIdentityItem[];
};

export type RevoltIdentitiesResult = {
  items: RevoltIdentityItem[];
};

export type KeybaseIdentitiesResult = {
  items: KeybaseIdentityItem[];
};

export type DiscourseIdentitiesResult = {
  items: DiscourseIdentityItem[];
};

export type GitterIdentitiesResult = {
  items: GitterIdentityItem[];
};

export type ThreemaIdentitiesResult = {
  items: ThreemaIdentityItem[];
};

export type NostrIdentitiesResult = {
  items: NostrIdentityItem[];
};

export type MumbleIdentitiesResult = {
  items: MumbleIdentityItem[];
};

export type NextcloudTalkIdentitiesResult = {
  items: NextcloudTalkIdentityItem[];
};

export type RocketChatIdentitiesResult = {
  items: RocketChatIdentityItem[];
};
export type NtfyIdentitiesResult = { items: NtfyIdentityItem[]; };
export type GotifyIdentitiesResult = { items: GotifyIdentityItem[]; };
export type PumbleIdentitiesResult = { items: PumbleIdentityItem[]; };
export type FlockIdentitiesResult = { items: FlockIdentityItem[]; };
export type TwistIdentitiesResult = { items: TwistIdentityItem[]; };
export type DingTalkIdentitiesResult = { items: DingTalkIdentityItem[]; };
export type ZaloIdentitiesResult = { items: ZaloIdentityItem[]; };

export type UpsertIdentityResult = {
  id: string;
  enabled: boolean;
  access?: "public" | "private";
  pairingRequired?: boolean;
  applied?: boolean;
  starting?: boolean;
  error?: string;
};

export type DeleteIdentityResult = {
  id: string;
  deleted: boolean;
  applied?: boolean;
  starting?: boolean;
  error?: string;
};

export type TelegramIdentityUpsertInput = {
  id?: string;
  token: string;
  enabled?: boolean;
  directory?: string;
  access?: "public" | "private";
  pairingCodeHash?: string;
};

export type SlackIdentityUpsertInput = {
  id?: string;
  botToken: string;
  appToken: string;
  enabled?: boolean;
  directory?: string;
};

export type WhatsAppIdentityUpsertInput = {
  id?: string;
  enabled?: boolean;
  directory?: string;
  authDir?: string;
};

export type DiscordIdentityUpsertInput = {
  id?: string;
  token: string;
  enabled?: boolean;
  directory?: string;
};

export type MatrixIdentityUpsertInput = {
  id?: string;
  homeserverUrl: string;
  accessToken: string;
  userId?: string;
  enabled?: boolean;
  directory?: string;
};

export type EmailIdentityUpsertInput = {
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
};

export type WebhooksIdentityUpsertInput = {
  id?: string;
  endpointUrl: string;
  authHeader?: string;
  enabled?: boolean;
  directory?: string;
};

export type SignalIdentityUpsertInput = {
  id?: string;
  endpointUrl: string;
  number: string;
  authToken?: string;
  enabled?: boolean;
  directory?: string;
};

export type TeamsIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MattermostIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GoogleChatIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type WebexIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type FeishuIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ZulipIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type LineIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ViberIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type FacebookIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MastodonIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type BlueskyIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RedditIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type LinkedInIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type TwitchIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type IrcIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type XmppIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GuildedIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RevoltIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type KeybaseIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type DiscourseIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type GitterIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type ThreemaIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type NostrIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type MumbleIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type NextcloudTalkIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};

export type RocketChatIdentityUpsertInput = {
  id?: string;
  webhookUrl: string;
  enabled?: boolean;
  directory?: string;
};
export type NtfyIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type GotifyIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type PumbleIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type FlockIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type TwistIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type DingTalkIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };
export type ZaloIdentityUpsertInput = { id?: string; webhookUrl: string; enabled?: boolean; directory?: string; };

export type BindingItem = {
  channel: string;
  identityId: string;
  peerId: string;
  directory: string;
  updatedAt?: number;
};

export type BindingsListResult = {
  items: BindingItem[];
};

export type SendMessageInput = {
  channel: string;
  identityId?: string;
  directory?: string;
  peerId?: string;
  autoBind?: boolean;
  text?: string;
  parts?: OutboundMessagePart[];
};

export type SendMessageResult = {
  channel: string;
  directory: string;
  identityId?: string;
  peerId?: string;
  attempted: number;
  sent: number;
  failures?: Array<{ identityId: string; peerId: string; error: string }>;
  targets?: Array<{
    identityId: string;
    peerId: string;
    attemptedParts: number;
    sentParts: number;
    partResults: PartDeliveryResult[];
  }>;
  reason?: string;
};

export type HealthHandlers = {
  setGroupsEnabled?: (enabled: boolean) => Promise<GroupsConfigResult>;
  getGroupsEnabled?: () => boolean;
  listTelegramIdentities?: () => Promise<TelegramIdentitiesResult>;
  upsertTelegramIdentity?: (input: TelegramIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteTelegramIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listSlackIdentities?: () => Promise<SlackIdentitiesResult>;
  upsertSlackIdentity?: (input: SlackIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteSlackIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listWhatsAppIdentities?: () => Promise<WhatsAppIdentitiesResult>;
  upsertWhatsAppIdentity?: (input: WhatsAppIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteWhatsAppIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listDiscordIdentities?: () => Promise<DiscordIdentitiesResult>;
  upsertDiscordIdentity?: (input: DiscordIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteDiscordIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listMatrixIdentities?: () => Promise<MatrixIdentitiesResult>;
  upsertMatrixIdentity?: (input: MatrixIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteMatrixIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listEmailIdentities?: () => Promise<EmailIdentitiesResult>;
  upsertEmailIdentity?: (input: EmailIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteEmailIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listWebhooksIdentities?: () => Promise<WebhooksIdentitiesResult>;
  upsertWebhooksIdentity?: (input: WebhooksIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteWebhooksIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listSignalIdentities?: () => Promise<SignalIdentitiesResult>;
  upsertSignalIdentity?: (input: SignalIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteSignalIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listTeamsIdentities?: () => Promise<TeamsIdentitiesResult>;
  upsertTeamsIdentity?: (input: TeamsIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteTeamsIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listMattermostIdentities?: () => Promise<MattermostIdentitiesResult>;
  upsertMattermostIdentity?: (input: MattermostIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteMattermostIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listGoogleChatIdentities?: () => Promise<GoogleChatIdentitiesResult>;
  upsertGoogleChatIdentity?: (input: GoogleChatIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteGoogleChatIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listWebexIdentities?: () => Promise<WebexIdentitiesResult>;
  upsertWebexIdentity?: (input: WebexIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteWebexIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listFeishuIdentities?: () => Promise<FeishuIdentitiesResult>;
  upsertFeishuIdentity?: (input: FeishuIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteFeishuIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listZulipIdentities?: () => Promise<ZulipIdentitiesResult>;
  upsertZulipIdentity?: (input: ZulipIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteZulipIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listLineIdentities?: () => Promise<LineIdentitiesResult>;
  upsertLineIdentity?: (input: LineIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteLineIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listViberIdentities?: () => Promise<ViberIdentitiesResult>;
  upsertViberIdentity?: (input: ViberIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteViberIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listFacebookIdentities?: () => Promise<FacebookIdentitiesResult>;
  upsertFacebookIdentity?: (input: FacebookIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteFacebookIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listMastodonIdentities?: () => Promise<MastodonIdentitiesResult>;
  upsertMastodonIdentity?: (input: MastodonIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteMastodonIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listBlueskyIdentities?: () => Promise<BlueskyIdentitiesResult>;
  upsertBlueskyIdentity?: (input: BlueskyIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteBlueskyIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listRedditIdentities?: () => Promise<RedditIdentitiesResult>;
  upsertRedditIdentity?: (input: RedditIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteRedditIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listLinkedInIdentities?: () => Promise<LinkedInIdentitiesResult>;
  upsertLinkedInIdentity?: (input: LinkedInIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteLinkedInIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listTwitchIdentities?: () => Promise<TwitchIdentitiesResult>;
  upsertTwitchIdentity?: (input: TwitchIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteTwitchIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listIrcIdentities?: () => Promise<IrcIdentitiesResult>;
  upsertIrcIdentity?: (input: IrcIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteIrcIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listXmppIdentities?: () => Promise<XmppIdentitiesResult>;
  upsertXmppIdentity?: (input: XmppIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteXmppIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listGuildedIdentities?: () => Promise<GuildedIdentitiesResult>;
  upsertGuildedIdentity?: (input: GuildedIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteGuildedIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listRevoltIdentities?: () => Promise<RevoltIdentitiesResult>;
  upsertRevoltIdentity?: (input: RevoltIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteRevoltIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listKeybaseIdentities?: () => Promise<KeybaseIdentitiesResult>;
  upsertKeybaseIdentity?: (input: KeybaseIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteKeybaseIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listDiscourseIdentities?: () => Promise<DiscourseIdentitiesResult>;
  upsertDiscourseIdentity?: (input: DiscourseIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteDiscourseIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listGitterIdentities?: () => Promise<GitterIdentitiesResult>;
  upsertGitterIdentity?: (input: GitterIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteGitterIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listThreemaIdentities?: () => Promise<ThreemaIdentitiesResult>;
  upsertThreemaIdentity?: (input: ThreemaIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteThreemaIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listNostrIdentities?: () => Promise<NostrIdentitiesResult>;
  upsertNostrIdentity?: (input: NostrIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteNostrIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listMumbleIdentities?: () => Promise<MumbleIdentitiesResult>;
  upsertMumbleIdentity?: (input: MumbleIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteMumbleIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listNextcloudTalkIdentities?: () => Promise<NextcloudTalkIdentitiesResult>;
  upsertNextcloudTalkIdentity?: (input: NextcloudTalkIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteNextcloudTalkIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listRocketChatIdentities?: () => Promise<RocketChatIdentitiesResult>;
  upsertRocketChatIdentity?: (input: RocketChatIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteRocketChatIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listNtfyIdentities?: () => Promise<NtfyIdentitiesResult>;
  upsertNtfyIdentity?: (input: NtfyIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteNtfyIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listGotifyIdentities?: () => Promise<GotifyIdentitiesResult>;
  upsertGotifyIdentity?: (input: GotifyIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteGotifyIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listPumbleIdentities?: () => Promise<PumbleIdentitiesResult>;
  upsertPumbleIdentity?: (input: PumbleIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deletePumbleIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listFlockIdentities?: () => Promise<FlockIdentitiesResult>;
  upsertFlockIdentity?: (input: FlockIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteFlockIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listTwistIdentities?: () => Promise<TwistIdentitiesResult>;
  upsertTwistIdentity?: (input: TwistIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteTwistIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listDingTalkIdentities?: () => Promise<DingTalkIdentitiesResult>;
  upsertDingTalkIdentity?: (input: DingTalkIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteDingTalkIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listZaloIdentities?: () => Promise<ZaloIdentitiesResult>;
  upsertZaloIdentity?: (input: ZaloIdentityUpsertInput) => Promise<UpsertIdentityResult>;
  deleteZaloIdentity?: (id: string) => Promise<DeleteIdentityResult>;
  listBindings?: (filters?: { channel?: string; identityId?: string }) => Promise<BindingsListResult>;
  setBinding?: (input: { channel: string; identityId?: string; peerId: string; directory: string }) => Promise<void>;
  clearBinding?: (input: { channel: string; identityId?: string; peerId: string }) => Promise<void>;
  sendMessage?: (input: SendMessageInput) => Promise<SendMessageResult>;
};

export async function startHealthServer(
  port: number,
  getStatus: () => HealthSnapshot,
  logger: Logger,
  handlers: HealthHandlers = {},
) {
  const server = http.createServer((req, res) => {
    void (async () => {
      const requestOrigin = req.headers.origin;
      if (requestOrigin) {
        res.setHeader("Access-Control-Allow-Origin", requestOrigin);
        res.setHeader("Vary", "Origin");
      } else {
        res.setHeader("Access-Control-Allow-Origin", "*");
      }
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");

      const requestHeaders = req.headers["access-control-request-headers"];
      if (Array.isArray(requestHeaders)) {
        res.setHeader("Access-Control-Allow-Headers", requestHeaders.join(", "));
      } else if (typeof requestHeaders === "string" && requestHeaders.trim()) {
        res.setHeader("Access-Control-Allow-Headers", requestHeaders);
      } else {
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      }

      if (req.headers["access-control-request-private-network"] === "true") {
        res.setHeader("Access-Control-Allow-Private-Network", "true");
      }

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const pathname = req.url ? new URL(req.url, "http://localhost").pathname : "";

      if (!pathname || pathname === "/" || pathname === "/health") {
        const snapshot = getStatus();
        res.writeHead(snapshot.ok ? 200 : 503, {
          "Content-Type": "application/json",
        });
        res.end(JSON.stringify(snapshot));
        return;
      }

      // Legacy alias: POST /config/telegram-token -> upsert telegram identity "default".
      if (pathname === "/config/telegram-token" && req.method === "POST") {
        if (!handlers.upsertTelegramIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }

        try {
          const payload = JSON.parse(raw || "{}");
          const token = typeof payload.token === "string" ? payload.token.trim() : "";
          if (!token) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Token is required" }));
            return;
          }
          const result = await handlers.upsertTelegramIdentity({ id: "default", token, enabled: true });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, telegram: result }));
          return;
        } catch (error) {
          const statusRaw = (error as any)?.status;
          const status = typeof statusRaw === "number" && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error) }));
          return;
        }
      }

      // Legacy alias: POST /config/slack-tokens -> upsert slack identity "default".
      if (pathname === "/config/slack-tokens" && req.method === "POST") {
        if (!handlers.upsertSlackIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }

        try {
          const payload = JSON.parse(raw || "{}");
          const botToken = typeof payload.botToken === "string" ? payload.botToken.trim() : "";
          const appToken = typeof payload.appToken === "string" ? payload.appToken.trim() : "";
          if (!botToken || !appToken) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Slack botToken and appToken are required" }));
            return;
          }
          const result = await handlers.upsertSlackIdentity({ id: "default", botToken, appToken, enabled: true });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, slack: result }));
          return;
        } catch (error) {
          const statusRaw = (error as any)?.status;
          const status = typeof statusRaw === "number" && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error) }));
          return;
        }
      }

      // GET /identities/telegram
      if (pathname === "/identities/telegram" && req.method === "GET") {
        if (!handlers.listTelegramIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listTelegramIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          const statusRaw = (error as any)?.status;
          const status = typeof statusRaw === "number" && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error) }));
          return;
        }
      }

      // POST /identities/telegram
      if (pathname === "/identities/telegram" && req.method === "POST") {
        if (!handlers.upsertTelegramIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const token = typeof payload.token === "string" ? payload.token.trim() : "";
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const access = typeof payload.access === "string" ? payload.access.trim() : undefined;
          const pairingCodeHash = typeof payload.pairingCodeHash === "string" ? payload.pairingCodeHash.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!token) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "token is required" }));
            return;
          }
          const result = await handlers.upsertTelegramIdentity({
            id,
            token,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
            ...(access ? { access: access as "public" | "private" } : {}),
            ...(pairingCodeHash ? { pairingCodeHash } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, telegram: result }));
          return;
        } catch (error) {
          const statusRaw = (error as any)?.status;
          const status = typeof statusRaw === "number" && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error) }));
          return;
        }
      }

      // DELETE /identities/telegram/:id
      if (pathname.startsWith("/identities/telegram/") && req.method === "DELETE") {
        if (!handlers.deleteTelegramIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/telegram/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteTelegramIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, telegram: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/slack
      if (pathname === "/identities/slack" && req.method === "GET") {
        if (!handlers.listSlackIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listSlackIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/slack
      if (pathname === "/identities/slack" && req.method === "POST") {
        if (!handlers.upsertSlackIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const botToken = typeof payload.botToken === "string" ? payload.botToken.trim() : "";
          const appToken = typeof payload.appToken === "string" ? payload.appToken.trim() : "";
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!botToken || !appToken) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "botToken and appToken are required" }));
            return;
          }
          const result = await handlers.upsertSlackIdentity({
            id,
            botToken,
            appToken,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, slack: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/slack/:id
      if (pathname.startsWith("/identities/slack/") && req.method === "DELETE") {
        if (!handlers.deleteSlackIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/slack/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteSlackIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, slack: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/whatsapp
      if (pathname === "/identities/whatsapp" && req.method === "GET") {
        if (!handlers.listWhatsAppIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listWhatsAppIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/whatsapp
      if (pathname === "/identities/whatsapp" && req.method === "POST") {
        if (!handlers.upsertWhatsAppIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const authDir = typeof payload.authDir === "string" ? payload.authDir.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          const result = await handlers.upsertWhatsAppIdentity({
            id,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
            ...(authDir ? { authDir } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, whatsapp: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/whatsapp/:id
      if (pathname.startsWith("/identities/whatsapp/") && req.method === "DELETE") {
        if (!handlers.deleteWhatsAppIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/whatsapp/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteWhatsAppIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, whatsapp: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/discord
      if (pathname === "/identities/discord" && req.method === "GET") {
        if (!handlers.listDiscordIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listDiscordIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/discord
      if (pathname === "/identities/discord" && req.method === "POST") {
        if (!handlers.upsertDiscordIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const token = typeof payload.token === "string" ? payload.token.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!token) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "token is required" }));
            return;
          }
          const result = await handlers.upsertDiscordIdentity({
            id,
            token,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, discord: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/discord/:id
      if (pathname.startsWith("/identities/discord/") && req.method === "DELETE") {
        if (!handlers.deleteDiscordIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/discord/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteDiscordIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, discord: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/matrix
      if (pathname === "/identities/matrix" && req.method === "GET") {
        if (!handlers.listMatrixIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listMatrixIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/matrix
      if (pathname === "/identities/matrix" && req.method === "POST") {
        if (!handlers.upsertMatrixIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const homeserverUrl = typeof payload.homeserverUrl === "string" ? payload.homeserverUrl.trim() : "";
          const accessToken = typeof payload.accessToken === "string" ? payload.accessToken.trim() : "";
          const userId = typeof payload.userId === "string" ? payload.userId.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!homeserverUrl || !accessToken) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "homeserverUrl and accessToken are required" }));
            return;
          }
          const result = await handlers.upsertMatrixIdentity({
            id,
            homeserverUrl,
            accessToken,
            ...(userId ? { userId } : {}),
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, matrix: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/matrix/:id
      if (pathname.startsWith("/identities/matrix/") && req.method === "DELETE") {
        if (!handlers.deleteMatrixIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/matrix/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteMatrixIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, matrix: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/email
      if (pathname === "/identities/email" && req.method === "GET") {
        if (!handlers.listEmailIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listEmailIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/email
      if (pathname === "/identities/email" && req.method === "POST") {
        if (!handlers.upsertEmailIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const smtpHost = typeof payload.smtpHost === "string" ? payload.smtpHost.trim() : "";
          const smtpPort = Math.trunc(Number(payload.smtpPort ?? 0));
          const smtpSecure = payload.smtpSecure === true;
          const smtpUser = typeof payload.smtpUser === "string" ? payload.smtpUser.trim() : "";
          const smtpPass = typeof payload.smtpPass === "string" ? payload.smtpPass.trim() : "";
          const fromAddress = typeof payload.fromAddress === "string" ? payload.fromAddress.trim() : "";
          const imapHost = typeof payload.imapHost === "string" ? payload.imapHost.trim() : undefined;
          const imapPortRaw = payload.imapPort === undefined ? undefined : Math.trunc(Number(payload.imapPort));
          const imapPort = Number.isFinite(imapPortRaw) ? imapPortRaw : undefined;
          const imapSecure = payload.imapSecure === undefined ? undefined : payload.imapSecure === true;
          const imapUser = typeof payload.imapUser === "string" ? payload.imapUser.trim() : undefined;
          const imapPass = typeof payload.imapPass === "string" ? payload.imapPass.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "smtpHost, smtpPort, smtpUser, smtpPass, fromAddress are required" }));
            return;
          }
          const result = await handlers.upsertEmailIdentity({
            id,
            smtpHost,
            smtpPort,
            smtpSecure,
            smtpUser,
            smtpPass,
            fromAddress,
            ...(imapHost ? { imapHost } : {}),
            ...(imapPort ? { imapPort } : {}),
            ...(imapSecure === undefined ? {} : { imapSecure }),
            ...(imapUser ? { imapUser } : {}),
            ...(imapPass ? { imapPass } : {}),
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, email: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/email/:id
      if (pathname.startsWith("/identities/email/") && req.method === "DELETE") {
        if (!handlers.deleteEmailIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/email/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteEmailIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, email: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/webhooks
      if (pathname === "/identities/webhooks" && req.method === "GET") {
        if (!handlers.listWebhooksIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listWebhooksIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/webhooks
      if (pathname === "/identities/webhooks" && req.method === "POST") {
        if (!handlers.upsertWebhooksIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const endpointUrl = typeof payload.endpointUrl === "string" ? payload.endpointUrl.trim() : "";
          const authHeader = typeof payload.authHeader === "string" ? payload.authHeader.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!endpointUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "endpointUrl is required" }));
            return;
          }
          const result = await handlers.upsertWebhooksIdentity({
            id,
            endpointUrl,
            ...(authHeader ? { authHeader } : {}),
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, webhooks: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/webhooks/:id
      if (pathname.startsWith("/identities/webhooks/") && req.method === "DELETE") {
        if (!handlers.deleteWebhooksIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/webhooks/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteWebhooksIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, webhooks: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/signal
      if (pathname === "/identities/signal" && req.method === "GET") {
        if (!handlers.listSignalIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listSignalIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/signal
      if (pathname === "/identities/signal" && req.method === "POST") {
        if (!handlers.upsertSignalIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const endpointUrl = typeof payload.endpointUrl === "string" ? payload.endpointUrl.trim() : "";
          const number = typeof payload.number === "string" ? payload.number.trim() : "";
          const authToken = typeof payload.authToken === "string" ? payload.authToken.trim() : undefined;
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!endpointUrl || !number) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "endpointUrl and number are required" }));
            return;
          }
          const result = await handlers.upsertSignalIdentity({
            id,
            endpointUrl,
            number,
            ...(authToken ? { authToken } : {}),
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, signal: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/signal/:id
      if (pathname.startsWith("/identities/signal/") && req.method === "DELETE") {
        if (!handlers.deleteSignalIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/signal/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteSignalIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, signal: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/teams
      if (pathname === "/identities/teams" && req.method === "GET") {
        if (!handlers.listTeamsIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listTeamsIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/teams
      if (pathname === "/identities/teams" && req.method === "POST") {
        if (!handlers.upsertTeamsIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertTeamsIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, teams: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/teams/:id
      if (pathname.startsWith("/identities/teams/") && req.method === "DELETE") {
        if (!handlers.deleteTeamsIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/teams/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteTeamsIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, teams: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/mattermost
      if (pathname === "/identities/mattermost" && req.method === "GET") {
        if (!handlers.listMattermostIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listMattermostIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/mattermost
      if (pathname === "/identities/mattermost" && req.method === "POST") {
        if (!handlers.upsertMattermostIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertMattermostIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mattermost: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/mattermost/:id
      if (pathname.startsWith("/identities/mattermost/") && req.method === "DELETE") {
        if (!handlers.deleteMattermostIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/mattermost/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteMattermostIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mattermost: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/googlechat
      if (pathname === "/identities/googlechat" && req.method === "GET") {
        if (!handlers.listGoogleChatIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listGoogleChatIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/googlechat
      if (pathname === "/identities/googlechat" && req.method === "POST") {
        if (!handlers.upsertGoogleChatIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertGoogleChatIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, googlechat: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/googlechat/:id
      if (pathname.startsWith("/identities/googlechat/") && req.method === "DELETE") {
        if (!handlers.deleteGoogleChatIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/googlechat/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteGoogleChatIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, googlechat: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/webex
      if (pathname === "/identities/webex" && req.method === "GET") {
        if (!handlers.listWebexIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listWebexIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/webex
      if (pathname === "/identities/webex" && req.method === "POST") {
        if (!handlers.upsertWebexIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertWebexIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, webex: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/webex/:id
      if (pathname.startsWith("/identities/webex/") && req.method === "DELETE") {
        if (!handlers.deleteWebexIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/webex/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteWebexIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, webex: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/feishu
      if (pathname === "/identities/feishu" && req.method === "GET") {
        if (!handlers.listFeishuIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listFeishuIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/feishu
      if (pathname === "/identities/feishu" && req.method === "POST") {
        if (!handlers.upsertFeishuIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertFeishuIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, feishu: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/feishu/:id
      if (pathname.startsWith("/identities/feishu/") && req.method === "DELETE") {
        if (!handlers.deleteFeishuIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/feishu/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteFeishuIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, feishu: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/zulip
      if (pathname === "/identities/zulip" && req.method === "GET") {
        if (!handlers.listZulipIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listZulipIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/zulip
      if (pathname === "/identities/zulip" && req.method === "POST") {
        if (!handlers.upsertZulipIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertZulipIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, zulip: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/zulip/:id
      if (pathname.startsWith("/identities/zulip/") && req.method === "DELETE") {
        if (!handlers.deleteZulipIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/zulip/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteZulipIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, zulip: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/line
      if (pathname === "/identities/line" && req.method === "GET") {
        if (!handlers.listLineIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listLineIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/line
      if (pathname === "/identities/line" && req.method === "POST") {
        if (!handlers.upsertLineIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertLineIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, line: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/line/:id
      if (pathname.startsWith("/identities/line/") && req.method === "DELETE") {
        if (!handlers.deleteLineIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/line/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteLineIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, line: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/viber
      if (pathname === "/identities/viber" && req.method === "GET") {
        if (!handlers.listViberIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listViberIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/viber
      if (pathname === "/identities/viber" && req.method === "POST") {
        if (!handlers.upsertViberIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertViberIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, viber: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/viber/:id
      if (pathname.startsWith("/identities/viber/") && req.method === "DELETE") {
        if (!handlers.deleteViberIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/viber/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteViberIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, viber: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/facebook
      if (pathname === "/identities/facebook" && req.method === "GET") {
        if (!handlers.listFacebookIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listFacebookIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/facebook
      if (pathname === "/identities/facebook" && req.method === "POST") {
        if (!handlers.upsertFacebookIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertFacebookIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, facebook: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/facebook/:id
      if (pathname.startsWith("/identities/facebook/") && req.method === "DELETE") {
        if (!handlers.deleteFacebookIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/facebook/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteFacebookIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, facebook: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/mastodon
      if (pathname === "/identities/mastodon" && req.method === "GET") {
        if (!handlers.listMastodonIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listMastodonIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/mastodon
      if (pathname === "/identities/mastodon" && req.method === "POST") {
        if (!handlers.upsertMastodonIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertMastodonIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mastodon: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/mastodon/:id
      if (pathname.startsWith("/identities/mastodon/") && req.method === "DELETE") {
        if (!handlers.deleteMastodonIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/mastodon/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteMastodonIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, mastodon: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/bluesky
      if (pathname === "/identities/bluesky" && req.method === "GET") {
        if (!handlers.listBlueskyIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listBlueskyIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/bluesky
      if (pathname === "/identities/bluesky" && req.method === "POST") {
        if (!handlers.upsertBlueskyIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertBlueskyIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, bluesky: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/bluesky/:id
      if (pathname.startsWith("/identities/bluesky/") && req.method === "DELETE") {
        if (!handlers.deleteBlueskyIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/bluesky/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteBlueskyIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, bluesky: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/reddit
      if (pathname === "/identities/reddit" && req.method === "GET") {
        if (!handlers.listRedditIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listRedditIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/reddit
      if (pathname === "/identities/reddit" && req.method === "POST") {
        if (!handlers.upsertRedditIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertRedditIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, reddit: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/reddit/:id
      if (pathname.startsWith("/identities/reddit/") && req.method === "DELETE") {
        if (!handlers.deleteRedditIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/reddit/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteRedditIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, reddit: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/linkedin
      if (pathname === "/identities/linkedin" && req.method === "GET") {
        if (!handlers.listLinkedInIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listLinkedInIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/linkedin
      if (pathname === "/identities/linkedin" && req.method === "POST") {
        if (!handlers.upsertLinkedInIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertLinkedInIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, linkedin: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/linkedin/:id
      if (pathname.startsWith("/identities/linkedin/") && req.method === "DELETE") {
        if (!handlers.deleteLinkedInIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/linkedin/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteLinkedInIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, linkedin: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/twitch
      if (pathname === "/identities/twitch" && req.method === "GET") {
        if (!handlers.listTwitchIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listTwitchIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/twitch
      if (pathname === "/identities/twitch" && req.method === "POST") {
        if (!handlers.upsertTwitchIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertTwitchIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, twitch: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/twitch/:id
      if (pathname.startsWith("/identities/twitch/") && req.method === "DELETE") {
        if (!handlers.deleteTwitchIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/twitch/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteTwitchIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, twitch: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/irc
      if (pathname === "/identities/irc" && req.method === "GET") {
        if (!handlers.listIrcIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listIrcIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/irc
      if (pathname === "/identities/irc" && req.method === "POST") {
        if (!handlers.upsertIrcIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertIrcIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, irc: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/irc/:id
      if (pathname.startsWith("/identities/irc/") && req.method === "DELETE") {
        if (!handlers.deleteIrcIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/irc/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteIrcIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, irc: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/xmpp
      if (pathname === "/identities/xmpp" && req.method === "GET") {
        if (!handlers.listXmppIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listXmppIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/xmpp
      if (pathname === "/identities/xmpp" && req.method === "POST") {
        if (!handlers.upsertXmppIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertXmppIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, xmpp: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/xmpp/:id
      if (pathname.startsWith("/identities/xmpp/") && req.method === "DELETE") {
        if (!handlers.deleteXmppIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/xmpp/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteXmppIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, xmpp: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/guilded
      if (pathname === "/identities/guilded" && req.method === "GET") {
        if (!handlers.listGuildedIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listGuildedIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/guilded
      if (pathname === "/identities/guilded" && req.method === "POST") {
        if (!handlers.upsertGuildedIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertGuildedIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, guilded: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/guilded/:id
      if (pathname.startsWith("/identities/guilded/") && req.method === "DELETE") {
        if (!handlers.deleteGuildedIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/guilded/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteGuildedIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, guilded: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/revolt
      if (pathname === "/identities/revolt" && req.method === "GET") {
        if (!handlers.listRevoltIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listRevoltIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/revolt
      if (pathname === "/identities/revolt" && req.method === "POST") {
        if (!handlers.upsertRevoltIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertRevoltIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, revolt: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/revolt/:id
      if (pathname.startsWith("/identities/revolt/") && req.method === "DELETE") {
        if (!handlers.deleteRevoltIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/revolt/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteRevoltIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, revolt: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/keybase
      if (pathname === "/identities/keybase" && req.method === "GET") {
        if (!handlers.listKeybaseIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listKeybaseIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/keybase
      if (pathname === "/identities/keybase" && req.method === "POST") {
        if (!handlers.upsertKeybaseIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertKeybaseIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, keybase: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/keybase/:id
      if (pathname.startsWith("/identities/keybase/") && req.method === "DELETE") {
        if (!handlers.deleteKeybaseIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/keybase/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteKeybaseIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, keybase: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/discourse
      if (pathname === "/identities/discourse" && req.method === "GET") {
        if (!handlers.listDiscourseIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listDiscourseIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/discourse
      if (pathname === "/identities/discourse" && req.method === "POST") {
        if (!handlers.upsertDiscourseIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertDiscourseIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, discourse: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/discourse/:id
      if (pathname.startsWith("/identities/discourse/") && req.method === "DELETE") {
        if (!handlers.deleteDiscourseIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/discourse/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteDiscourseIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, discourse: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/gitter
      if (pathname === "/identities/gitter" && req.method === "GET") {
        if (!handlers.listGitterIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listGitterIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/gitter
      if (pathname === "/identities/gitter" && req.method === "POST") {
        if (!handlers.upsertGitterIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertGitterIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, gitter: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/gitter/:id
      if (pathname.startsWith("/identities/gitter/") && req.method === "DELETE") {
        if (!handlers.deleteGitterIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/gitter/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteGitterIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, gitter: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/threema
      if (pathname === "/identities/threema" && req.method === "GET") {
        if (!handlers.listThreemaIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listThreemaIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/threema
      if (pathname === "/identities/threema" && req.method === "POST") {
        if (!handlers.upsertThreemaIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertThreemaIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, threema: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/threema/:id
      if (pathname.startsWith("/identities/threema/") && req.method === "DELETE") {
        if (!handlers.deleteThreemaIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/threema/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteThreemaIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, threema: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/nostr
      if (pathname === "/identities/nostr" && req.method === "GET") {
        if (!handlers.listNostrIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listNostrIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/nostr
      if (pathname === "/identities/nostr" && req.method === "POST") {
        if (!handlers.upsertNostrIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertNostrIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, nostr: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/nostr/:id
      if (pathname.startsWith("/identities/nostr/") && req.method === "DELETE") {
        if (!handlers.deleteNostrIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/nostr/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteNostrIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, nostr: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /identities/mumble
      if (pathname === "/identities/mumble" && req.method === "GET") {
        if (!handlers.listMumbleIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return;
        }
        try { const result = await handlers.listMumbleIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/mumble
      if (pathname === "/identities/mumble" && req.method === "POST") {
        if (!handlers.upsertMumbleIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return;
        }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertMumbleIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, mumble: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/mumble/:id
      if (pathname.startsWith("/identities/mumble/") && req.method === "DELETE") {
        if (!handlers.deleteMumbleIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/mumble/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteMumbleIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, mumble: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/nextcloudtalk
      if (pathname === "/identities/nextcloudtalk" && req.method === "GET") {
        if (!handlers.listNextcloudTalkIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listNextcloudTalkIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/nextcloudtalk
      if (pathname === "/identities/nextcloudtalk" && req.method === "POST") {
        if (!handlers.upsertNextcloudTalkIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertNextcloudTalkIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, nextcloudtalk: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/nextcloudtalk/:id
      if (pathname.startsWith("/identities/nextcloudtalk/") && req.method === "DELETE") {
        if (!handlers.deleteNextcloudTalkIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/nextcloudtalk/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteNextcloudTalkIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, nextcloudtalk: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/rocketchat
      if (pathname === "/identities/rocketchat" && req.method === "GET") {
        if (!handlers.listRocketChatIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listRocketChatIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/rocketchat
      if (pathname === "/identities/rocketchat" && req.method === "POST") {
        if (!handlers.upsertRocketChatIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertRocketChatIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, rocketchat: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/rocketchat/:id
      if (pathname.startsWith("/identities/rocketchat/") && req.method === "DELETE") {
        if (!handlers.deleteRocketChatIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/rocketchat/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteRocketChatIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, rocketchat: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/ntfy
      if (pathname === "/identities/ntfy" && req.method === "GET") {
        if (!handlers.listNtfyIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listNtfyIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/ntfy
      if (pathname === "/identities/ntfy" && req.method === "POST") {
        if (!handlers.upsertNtfyIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertNtfyIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ntfy: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/ntfy/:id
      if (pathname.startsWith("/identities/ntfy/") && req.method === "DELETE") {
        if (!handlers.deleteNtfyIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/ntfy/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteNtfyIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ntfy: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/gotify
      if (pathname === "/identities/gotify" && req.method === "GET") {
        if (!handlers.listGotifyIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listGotifyIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/gotify
      if (pathname === "/identities/gotify" && req.method === "POST") {
        if (!handlers.upsertGotifyIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertGotifyIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, gotify: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/gotify/:id
      if (pathname.startsWith("/identities/gotify/") && req.method === "DELETE") {
        if (!handlers.deleteGotifyIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/gotify/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteGotifyIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, gotify: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/pumble
      if (pathname === "/identities/pumble" && req.method === "GET") {
        if (!handlers.listPumbleIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listPumbleIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/pumble
      if (pathname === "/identities/pumble" && req.method === "POST") {
        if (!handlers.upsertPumbleIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertPumbleIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, pumble: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/pumble/:id
      if (pathname.startsWith("/identities/pumble/") && req.method === "DELETE") {
        if (!handlers.deletePumbleIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/pumble/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deletePumbleIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, pumble: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/flock
      if (pathname === "/identities/flock" && req.method === "GET") {
        if (!handlers.listFlockIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listFlockIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/flock
      if (pathname === "/identities/flock" && req.method === "POST") {
        if (!handlers.upsertFlockIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertFlockIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, flock: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/flock/:id
      if (pathname.startsWith("/identities/flock/") && req.method === "DELETE") {
        if (!handlers.deleteFlockIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/flock/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteFlockIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, flock: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/twist
      if (pathname === "/identities/twist" && req.method === "GET") {
        if (!handlers.listTwistIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listTwistIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/twist
      if (pathname === "/identities/twist" && req.method === "POST") {
        if (!handlers.upsertTwistIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertTwistIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, twist: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/twist/:id
      if (pathname.startsWith("/identities/twist/") && req.method === "DELETE") {
        if (!handlers.deleteTwistIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/twist/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteTwistIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, twist: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/dingtalk
      if (pathname === "/identities/dingtalk" && req.method === "GET") {
        if (!handlers.listDingTalkIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listDingTalkIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/dingtalk
      if (pathname === "/identities/dingtalk" && req.method === "POST") {
        if (!handlers.upsertDingTalkIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertDingTalkIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, dingtalk: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/dingtalk/:id
      if (pathname.startsWith("/identities/dingtalk/") && req.method === "DELETE") {
        if (!handlers.deleteDingTalkIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/dingtalk/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteDingTalkIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, dingtalk: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/zalo
      if (pathname === "/identities/zalo" && req.method === "GET") {
        if (!handlers.listZaloIdentities) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        try { const result = await handlers.listZaloIdentities(); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, ...result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // POST /identities/zalo
      if (pathname === "/identities/zalo" && req.method === "POST") {
        if (!handlers.upsertZaloIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        let raw = ""; for await (const chunk of req) { raw += chunk.toString(); if (raw.length > 1024 * 1024) { res.writeHead(413, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Payload too large" })); return; } }
        try {
          const payload = JSON.parse(raw || "{}"); const id = typeof payload.id === "string" ? payload.id.trim() : undefined; const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : ""; const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined; const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" })); return; }
          const result = await handlers.upsertZaloIdentity({ id, webhookUrl, ...(enabled === undefined ? {} : { enabled }), ...(directory ? { directory } : {}) });
          res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, zalo: result })); return;
        } catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }
      // DELETE /identities/zalo/:id
      if (pathname.startsWith("/identities/zalo/") && req.method === "DELETE") {
        if (!handlers.deleteZaloIdentity) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "Not supported" })); return; }
        const id = pathname.slice("/identities/zalo/".length).trim(); if (!id) { res.writeHead(400, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: "id is required" })); return; }
        try { const result = await handlers.deleteZaloIdentity(id); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, zalo: result })); return; }
        catch (error) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: false, error: String(error) })); return; }
      }

      // GET /identities/teams
      if (pathname === "/identities/teams" && req.method === "GET") {
        if (!handlers.listTeamsIdentities) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        try {
          const result = await handlers.listTeamsIdentities();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // POST /identities/teams
      if (pathname === "/identities/teams" && req.method === "POST") {
        if (!handlers.upsertTeamsIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }
        try {
          const payload = JSON.parse(raw || "{}");
          const id = typeof payload.id === "string" ? payload.id.trim() : undefined;
          const webhookUrl = typeof payload.webhookUrl === "string" ? payload.webhookUrl.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : undefined;
          const enabled = payload.enabled === undefined ? undefined : payload.enabled === true || payload.enabled === "true";
          if (!webhookUrl) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "webhookUrl is required" }));
            return;
          }
          const result = await handlers.upsertTeamsIdentity({
            id,
            webhookUrl,
            ...(enabled === undefined ? {} : { enabled }),
            ...(directory ? { directory } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, teams: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // DELETE /identities/teams/:id
      if (pathname.startsWith("/identities/teams/") && req.method === "DELETE") {
        if (!handlers.deleteTeamsIdentity) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }
        const id = pathname.slice("/identities/teams/".length).trim();
        if (!id) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "id is required" }));
          return;
        }
        try {
          const result = await handlers.deleteTeamsIdentity(id);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, teams: result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      // GET /config/groups - get current groups setting
      if (pathname === "/config/groups" && req.method === "GET") {
        if (!handlers.getGroupsEnabled) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        const groupsEnabled = handlers.getGroupsEnabled();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, groupsEnabled }));
        return;
      }

      // POST /config/groups - set groups enabled
      if (pathname === "/config/groups" && req.method === "POST") {
        if (!handlers.setGroupsEnabled) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }

        try {
          const payload = JSON.parse(raw || "{}");
          const enabled = payload.enabled === true || payload.enabled === "true";

          const result = await handlers.setGroupsEnabled(enabled);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      if (pathname === "/bindings" && req.method === "GET") {
        if (!handlers.listBindings) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        try {
          const parsed = req.url ? new URL(req.url, "http://localhost") : null;
          const channel = typeof parsed?.searchParams.get("channel") === "string" ? parsed?.searchParams.get("channel") ?? undefined : undefined;
          const identityId = typeof parsed?.searchParams.get("identityId") === "string" ? parsed?.searchParams.get("identityId") ?? undefined : undefined;
          const result = await handlers.listBindings({
            ...(channel?.trim() ? { channel: channel.trim() } : {}),
            ...(identityId?.trim() ? { identityId: identityId.trim() } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      if (pathname === "/bindings" && req.method === "POST") {
        if (!handlers.setBinding && !handlers.clearBinding) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }

        try {
          const payload = JSON.parse(raw || "{}");
          const channel = typeof payload.channel === "string" ? payload.channel.trim() : "";
          const identityId = typeof payload.identityId === "string" ? payload.identityId.trim() : "";
          const peerId = typeof payload.peerId === "string" ? payload.peerId.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : "";

          if (!channel || !peerId) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "channel and peerId are required" }));
            return;
          }

          if (!directory) {
            if (!handlers.clearBinding) {
              res.writeHead(404, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: "Not supported" }));
              return;
            }
            await handlers.clearBinding({ channel, identityId: identityId || undefined, peerId });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
          }

          if (!handlers.setBinding) {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Not supported" }));
            return;
          }
          await handlers.setBinding({ channel, identityId: identityId || undefined, peerId, directory });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
          return;
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error) }));
          return;
        }
      }

      if (pathname === "/send" && req.method === "POST") {
        if (!handlers.sendMessage) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Not supported" }));
          return;
        }

        let raw = "";
        for await (const chunk of req) {
          raw += chunk.toString();
          if (raw.length > 1024 * 1024) {
            res.writeHead(413, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
            return;
          }
        }

        try {
          const payload = JSON.parse(raw || "{}");
          const channel = typeof payload.channel === "string" ? payload.channel.trim() : "";
          const identityId = typeof payload.identityId === "string" ? payload.identityId.trim() : "";
          const directory = typeof payload.directory === "string" ? payload.directory.trim() : "";
          const peerId = typeof payload.peerId === "string" ? payload.peerId.trim() : "";
          const autoBind = payload.autoBind === true;
          const text = typeof payload.text === "string" ? payload.text : "";
          const parts = Array.isArray(payload.parts) ? (payload.parts as OutboundMessagePart[]) : undefined;
          const hasText = text.trim().length > 0;
          const hasParts = Array.isArray(parts) && parts.length > 0;
          if (!channel || (!hasText && !hasParts) || (!directory && !peerId)) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: "channel, at least one of text/parts, and either directory or peerId are required",
              }),
            );
            return;
          }

          const result = await handlers.sendMessage({
            channel,
            ...(identityId ? { identityId } : {}),
            ...(directory ? { directory } : {}),
            ...(peerId ? { peerId } : {}),
            ...(autoBind ? { autoBind: true } : {}),
            ...(hasText ? { text } : {}),
            ...(hasParts ? { parts } : {}),
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, ...result }));
          return;
        } catch (error) {
          const statusRaw = (error as any)?.status;
          const status = typeof statusRaw === "number" && statusRaw >= 400 && statusRaw < 600 ? statusRaw : 500;
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(error instanceof Error ? error.message : error) }));
          return;
        }
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Not found" }));
    })().catch((error) => {
      logger.error({ error }, "health server request failed");
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Internal error" }));
    });
  });

  const host = (process.env.OPENCODE_ROUTER_HEALTH_HOST ?? "").trim() || "127.0.0.1";

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: unknown) => {
        server.removeListener("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EADDRINUSE") {
      throw new Error(
        `Failed to start health server on ${host}:${port}. Port is in use. ` +
          `Set OPENCODE_ROUTER_HEALTH_PORT, OPENCODE_ROUTER_HEALTH_PORT, or PORT to a free port.`,
      );
    }
    throw error;
  }

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  logger.info({ host, port: actualPort }, "health server listening");

  return () => {
    server.close();
  };
}
