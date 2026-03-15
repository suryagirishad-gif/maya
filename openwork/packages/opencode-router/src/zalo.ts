import type { Logger } from "pino";

import type { Config, ZaloIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "zalo";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type ZaloAdapter = {
  name: "zalo";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;

async function postZalo(identity: ZaloIdentity, text: string): Promise<void> {
  const response = await fetch(identity.webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(`zalo webhook failed (${response.status})`);
}

export function createZaloAdapter(
  identity: ZaloIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): ZaloAdapter {
  if (!identity.webhookUrl?.trim()) throw new Error("Zalo webhookUrl is required");
  const log = logger.child({ channel: "zalo", identityId: identity.id });
  return {
    name: "zalo",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("zalo adapter started");
    },
    async stop() {
      log.info("zalo adapter stopped");
    },
    async sendText(_peerId: string, text: string) {
      await postZalo(identity, text);
    },
    async sendMessage(_peerId: string, message: { parts: OutboundMessagePart[] }) {
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await postZalo(identity, part.text);
          } else {
            const descriptor = part.filename || part.filePath;
            await postZalo(identity, `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`);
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
