import type { Logger } from "pino";

import type { Config, FeishuIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "feishu";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type FeishuAdapter = {
  name: "feishu";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;

async function postFeishu(identity: FeishuIdentity, text: string): Promise<void> {
  const response = await fetch(identity.webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      msg_type: "text",
      content: {
        text,
      },
    }),
  });
  if (!response.ok) throw new Error(`feishu webhook failed (${response.status})`);
}

export function createFeishuAdapter(
  identity: FeishuIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): FeishuAdapter {
  if (!identity.webhookUrl?.trim()) throw new Error("Feishu webhookUrl is required");
  const log = logger.child({ channel: "feishu", identityId: identity.id });
  return {
    name: "feishu",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("feishu adapter started");
    },
    async stop() {
      log.info("feishu adapter stopped");
    },
    async sendText(_peerId: string, text: string) {
      await postFeishu(identity, text);
    },
    async sendMessage(_peerId: string, message: { parts: OutboundMessagePart[] }) {
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await postFeishu(identity, part.text);
          } else {
            const descriptor = part.filename || part.filePath;
            await postFeishu(identity, `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`);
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
