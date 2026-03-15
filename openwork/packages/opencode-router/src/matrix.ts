import type { Logger } from "pino";
import sdk from "matrix-js-sdk";

import type { Config, MatrixIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";
import { chunkText } from "./text.js";

type MatrixClient = ReturnType<typeof sdk.createClient>;

export type InboundMessage = {
  channel: "matrix";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type MatrixAdapter = {
  name: "matrix";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 3800;

function normalizeMatrixPeerId(peerId: string): string {
  return peerId.trim();
}

export function createMatrixAdapter(
  identity: MatrixIdentity,
  config: Config,
  logger: Logger,
  onMessage: MessageHandler,
): MatrixAdapter {
  const homeserverUrl = identity.homeserverUrl?.trim() ?? "";
  const accessToken = identity.accessToken?.trim() ?? "";
  const userId = identity.userId?.trim() || undefined;
  if (!homeserverUrl || !accessToken) {
    throw new Error("Matrix homeserverUrl and accessToken are required for Matrix adapter");
  }

  const log = logger.child({ channel: "matrix", identityId: identity.id });
  let client: MatrixClient | null = null;
  let started = false;
  let inboundListener: ((event: any, room: any, toStartOfTimeline: boolean) => void) | null = null;

  return {
    name: "matrix",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      if (started) return;
      client = sdk.createClient({
        baseUrl: homeserverUrl,
        accessToken,
        ...(userId ? { userId } : {}),
      });

      inboundListener = async (event: any, room: any, toStartOfTimeline: boolean) => {
        try {
          if (toStartOfTimeline) return;
          if (!event || typeof event.getType !== "function") return;
          if (event.getType() !== "m.room.message") return;
          const sender = typeof event.getSender === "function" ? event.getSender() : "";
          if (sender && userId && sender === userId) return;
          const roomId = room?.roomId || event.getRoomId?.() || "";
          if (!roomId) return;
          if (!config.groupsEnabled && !roomId.startsWith("!")) return;
          const content = event.getContent?.() ?? {};
          const text = typeof content?.body === "string" ? content.body.trim() : "";
          if (!text) return;
          await onMessage({
            channel: "matrix",
            identityId: identity.id,
            peerId: String(roomId),
            text,
            parts: [{ type: "text", text }],
            raw: event,
          });
        } catch (error) {
          log.error({ error }, "matrix inbound handler failed");
        }
      };

      (client as any).on("Room.timeline", inboundListener);
      await client.startClient({ initialSyncLimit: 5 });
      started = true;
      log.info("matrix adapter started");
    },
    async stop() {
      if (!started) return;
      started = false;
      if (client && inboundListener) {
        (client as any).removeListener("Room.timeline", inboundListener);
      }
      inboundListener = null;
      if (client) {
        client.stopClient();
      }
      client = null;
      log.info("matrix adapter stopped");
    },
    async sendText(peerId: string, text: string) {
      if (!client) throw new Error("Matrix adapter not started");
      const roomId = normalizeMatrixPeerId(peerId);
      if (!roomId) throw new Error("Matrix peerId (room id) is required");
      const chunks = chunkText(text, MAX_TEXT_LENGTH);
      for (const chunk of chunks) {
        await (client as any).sendEvent(roomId, "m.room.message", {
          msgtype: "m.text",
          body: chunk,
        });
      }
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const roomId = normalizeMatrixPeerId(peerId);
      if (!roomId) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "invalid_peer",
            retryable: false,
            error: "Matrix peerId (room id) is required",
          })),
        };
      }
      if (!client) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "not_ready",
            retryable: true,
            error: "Matrix adapter not started",
          })),
        };
      }

      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            const chunks = chunkText(part.text, MAX_TEXT_LENGTH);
            for (const chunk of chunks) {
              await (client as any).sendEvent(roomId, "m.room.message", { msgtype: "m.text", body: chunk });
            }
          } else {
            // Matrix media upload flow varies by homeserver and content repo; ship as file path notice for now.
            const descriptor = part.filename || part.filePath;
            await (client as any).sendEvent(roomId, "m.room.message", {
              msgtype: "m.text",
              body: `${part.caption ? `${part.caption}\n` : ""}[${part.type}] ${descriptor}`,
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
