import type { Logger } from "pino";

import type { Config, WebhooksIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "webhooks";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type WebhooksAdapter = {
  name: "webhooks";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;

async function postWebhook(
  identity: WebhooksIdentity,
  peerId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (identity.authHeader?.trim()) {
    headers.authorization = identity.authHeader.trim();
  }
  const response = await fetch(identity.endpointUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      channel: "webhooks",
      identityId: identity.id,
      peerId,
      timestamp: Date.now(),
      ...payload,
    }),
  });
  if (!response.ok) {
    throw new Error(`webhook request failed (${response.status})`);
  }
}

export function createWebhooksAdapter(
  identity: WebhooksIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): WebhooksAdapter {
  const endpointUrl = identity.endpointUrl?.trim() ?? "";
  if (!endpointUrl) {
    throw new Error("Webhooks endpointUrl is required");
  }
  const log = logger.child({ channel: "webhooks", identityId: identity.id });

  return {
    name: "webhooks",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("webhooks adapter started");
    },
    async stop() {
      log.info("webhooks adapter stopped");
    },
    async sendText(peerId: string, text: string) {
      await postWebhook(identity, peerId.trim(), { text });
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await postWebhook(identity, peerId.trim(), { type: "text", text: part.text });
          } else {
            await postWebhook(identity, peerId.trim(), {
              type: part.type,
              filePath: part.filePath,
              filename: part.filename,
              mimeType: part.mimeType,
              caption: part.caption,
            });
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
      return {
        attemptedParts: message.parts.length,
        sentParts,
        partResults,
      };
    },
  };
}
