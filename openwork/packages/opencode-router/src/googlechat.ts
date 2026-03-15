import type { Logger } from "pino";

import type { Config, GoogleChatIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "googlechat";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type GoogleChatAdapter = {
  name: "googlechat";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;

async function postGoogleChat(identity: GoogleChatIdentity, text: string): Promise<void> {
  const response = await fetch(identity.webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(`google chat webhook failed (${response.status})`);
}

export function createGoogleChatAdapter(
  identity: GoogleChatIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): GoogleChatAdapter {
  if (!identity.webhookUrl?.trim()) throw new Error("Google Chat webhookUrl is required");
  const log = logger.child({ channel: "googlechat", identityId: identity.id });
  return {
    name: "googlechat",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("google chat adapter started");
    },
    async stop() {
      log.info("google chat adapter stopped");
    },
    async sendText(_peerId: string, text: string) {
      await postGoogleChat(identity, text);
    },
    async sendMessage(_peerId: string, message: { parts: OutboundMessagePart[] }) {
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await postGoogleChat(identity, part.text);
          } else {
            const descriptor = part.filename || part.filePath;
            await postGoogleChat(identity, `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`);
          }
          sentParts += 1;
          partResults.push({ index, type: part.type, sent: true });
        } catch (error) {
          const classified = classifyDeliveryError(error);
          partResults.push({
            index,
            type: part.type,
            sent: false,
            code: classified.code,
            retryable: classified.retryable,
            error: classified.message,
          });
        }
      }
      return { attemptedParts: message.parts.length, sentParts, partResults };
    },
  };
}
