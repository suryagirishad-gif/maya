import type { Logger } from "pino";

import type { Config, LinkedInIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "linkedin";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type LinkedInAdapter = {
  name: "linkedin";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;

async function postLinkedIn(identity: LinkedInIdentity, text: string): Promise<void> {
  const response = await fetch(identity.webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(`linkedin webhook failed (${response.status})`);
}

export function createLinkedInAdapter(
  identity: LinkedInIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): LinkedInAdapter {
  if (!identity.webhookUrl?.trim()) throw new Error("LinkedIn webhookUrl is required");
  const log = logger.child({ channel: "linkedin", identityId: identity.id });
  return {
    name: "linkedin",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("linkedin adapter started");
    },
    async stop() {
      log.info("linkedin adapter stopped");
    },
    async sendText(_peerId: string, text: string) {
      await postLinkedIn(identity, text);
    },
    async sendMessage(_peerId: string, message: { parts: OutboundMessagePart[] }) {
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await postLinkedIn(identity, part.text);
          } else {
            const descriptor = part.filename || part.filePath;
            await postLinkedIn(identity, `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`);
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
