import type { Logger } from "pino";

import type { Config, SignalIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";

export type InboundMessage = {
  channel: "signal";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type SignalAdapter = {
  name: "signal";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 12_000;

async function sendSignal(identity: SignalIdentity, peerId: string, message: string): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (identity.authToken?.trim()) {
    headers.authorization = `Basic ${identity.authToken.trim()}`;
  }
  const response = await fetch(`${identity.endpointUrl.replace(/\/+$/, "")}/v2/send`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      message,
      number: identity.number,
      recipients: [peerId],
    }),
  });
  if (!response.ok) {
    throw new Error(`signal send failed (${response.status})`);
  }
}

export function createSignalAdapter(
  identity: SignalIdentity,
  _config: Config,
  logger: Logger,
  _onMessage: MessageHandler,
): SignalAdapter {
  if (!identity.endpointUrl?.trim() || !identity.number?.trim()) {
    throw new Error("Signal endpointUrl and number are required");
  }
  const log = logger.child({ channel: "signal", identityId: identity.id });
  return {
    name: "signal",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      log.info("signal adapter started");
    },
    async stop() {
      log.info("signal adapter stopped");
    },
    async sendText(peerId: string, text: string) {
      const recipient = peerId.trim();
      if (!recipient) throw new Error("Signal peerId is required");
      await sendSignal(identity, recipient, text);
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const recipient = peerId.trim();
      if (!recipient) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "invalid_peer",
            retryable: false,
            error: "Signal peerId is required",
          })),
        };
      }
      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await sendSignal(identity, recipient, part.text);
          } else {
            const descriptor = part.filename || part.filePath;
            await sendSignal(identity, recipient, `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`);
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
