import { AttachmentBuilder, ChannelType, Client, GatewayIntentBits, Partials, type Message } from "discord.js";
import type { Logger } from "pino";

import type { Config, DiscordIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";
import { chunkText } from "./text.js";

export type InboundMessage = {
  channel: "discord";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type DiscordAdapter = {
  name: "discord";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
  sendTyping?(peerId: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 1900;

function normalizeDiscordPeerId(peerId: string): string {
  const trimmed = peerId.trim();
  if (!trimmed) return "";
  // Either channelId or channelId|threadId. We send to first segment.
  return trimmed.split("|")[0]?.trim() ?? "";
}

export function createDiscordAdapter(
  identity: DiscordIdentity,
  config: Config,
  logger: Logger,
  onMessage: MessageHandler,
): DiscordAdapter {
  const token = identity.token?.trim() ?? "";
  if (!token) {
    throw new Error("Discord token is required for Discord adapter");
  }

  const log = logger.child({ channel: "discord", identityId: identity.id });
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
  });

  let started = false;

  const isIgnoredMessage = (message: Message) => {
    if (message.author?.bot) return true;
    if (!config.groupsEnabled && message.channel.type !== ChannelType.DM) return true;
    return false;
  };

  client.on("messageCreate", async (message) => {
    try {
      if (isIgnoredMessage(message)) return;
      const content = (message.content ?? "").trim();
      if (!content) return;
      await onMessage({
        channel: "discord",
        identityId: identity.id,
        peerId: String(message.channelId),
        text: content,
        parts: [{ type: "text", text: content }],
        raw: message,
      });
    } catch (error) {
      log.error({ error }, "discord inbound handler failed");
    }
  });

  return {
    name: "discord",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      if (started) return;
      await client.login(token);
      started = true;
      log.info("discord adapter started");
    },
    async stop() {
      if (!started) return;
      started = false;
      await client.destroy();
      log.info("discord adapter stopped");
    },
    async sendTyping(peerId: string) {
      const channelId = normalizeDiscordPeerId(peerId);
      if (!channelId) return;
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased()) return;
      if (!("sendTyping" in channel) || typeof (channel as any).sendTyping !== "function") return;
      await (channel as any).sendTyping();
    },
    async sendText(peerId: string, text: string) {
      const channelId = normalizeDiscordPeerId(peerId);
      if (!channelId) throw new Error("Discord peerId (channel id) is required");
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased() || !("send" in channel) || typeof (channel as any).send !== "function") {
        throw new Error("Discord target channel not found or not text-based");
      }
      const chunks = chunkText(text, MAX_TEXT_LENGTH);
      for (const chunk of chunks) {
        await (channel as any).send(chunk);
      }
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const results: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      const channelId = normalizeDiscordPeerId(peerId);
      if (!channelId) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "invalid_peer",
            retryable: false,
            error: "Discord peerId (channel id) is required",
          })),
        };
      }
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased() || !("send" in channel) || typeof (channel as any).send !== "function") {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "not_found",
            retryable: false,
            error: "Discord target channel not found or not text-based",
          })),
        };
      }

      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            const chunks = chunkText(part.text, MAX_TEXT_LENGTH);
            for (const chunk of chunks) {
              await (channel as any).send(chunk);
            }
          } else {
            const file = new AttachmentBuilder(part.filePath, {
              ...(part.filename ? { name: part.filename } : {}),
            });
            await (channel as any).send({
              ...(part.caption ? { content: part.caption } : {}),
              files: [file],
            });
          }
          sentParts += 1;
          results.push({ index, type: part.type, sent: true });
        } catch (error) {
          const classified = classifyDeliveryError(error);
          results.push({
            index,
            type: part.type,
            sent: false,
            code: classified.code,
            retryable: classified.retryable,
            error: classified.message,
          });
        }
      }

      return {
        attemptedParts: message.parts.length,
        sentParts,
        partResults: results,
      };
    },
  };
}
