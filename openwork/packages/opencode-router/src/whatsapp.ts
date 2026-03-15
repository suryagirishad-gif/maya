import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import type { Logger } from "pino";

import type { Config, WhatsAppIdentity } from "./config.js";
import { classifyDeliveryError, withDeliveryRetry } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";
import { chunkText } from "./text.js";

export type InboundMessage = {
  channel: "whatsapp";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
  fromMe?: boolean;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type WhatsAppAdapter = {
  name: "whatsapp";
  identityId: string;
  maxTextLength: number;
  getRuntimeStatus(): { connected: boolean; qrCode: string | null };
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 4096;

function normalizeWhatsAppPeerId(peerId: string): string {
  const trimmed = peerId.trim();
  if (!trimmed) return "";
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replace(/\D+/g, "");
  if (!digits) return trimmed;
  return `${digits}@s.whatsapp.net`;
}

function extractText(message: WAMessage): string {
  const msg = message.message as any;
  return (
    msg?.conversation ??
    msg?.extendedTextMessage?.text ??
    msg?.imageMessage?.caption ??
    msg?.videoMessage?.caption ??
    ""
  );
}

export function createWhatsAppAdapter(
  identity: WhatsAppIdentity,
  config: Config,
  logger: Logger,
  onMessage: MessageHandler,
): WhatsAppAdapter {
  const log = logger.child({ channel: "whatsapp", identityId: identity.id });
  const authDir = (() => {
    const configured = identity.authDir?.trim() ?? "";
    if (!configured) return join(config.dataDir, "whatsapp", identity.id);
    return isAbsolute(configured) ? configured : join(config.opencodeDirectory, configured);
  })();

  let socket: WASocket | null = null;
  let started = false;
  let connected = false;
  let latestQrCode: string | null = null;

  const sendMediaPart = async (peerId: string, part: Exclude<OutboundMessagePart, { type: "text" }>) => {
    if (!socket) throw new Error("WhatsApp adapter not started");
    const filePath = part.filePath;
    const buffer = await readFile(filePath);
    if (part.type === "image") {
      await socket.sendMessage(peerId, {
        image: buffer,
        ...(part.caption ? { caption: part.caption } : {}),
      });
      return;
    }
    if (part.type === "audio") {
      await socket.sendMessage(peerId, {
        audio: buffer,
        mimetype: part.mimeType || "audio/ogg",
      });
      return;
    }
    await socket.sendMessage(peerId, {
      document: buffer,
      fileName: part.filename || filePath.split(/[\\/]/).pop() || "file",
      mimetype: part.mimeType || "application/octet-stream",
      ...(part.caption ? { caption: part.caption } : {}),
    });
  };

  return {
    name: "whatsapp",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    getRuntimeStatus() {
      return {
        connected,
        qrCode: latestQrCode,
      };
    },
    async start() {
      if (started) return;
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const { version } = await fetchLatestBaileysVersion();
      socket = makeWASocket({
        auth: state,
        browser: Browsers.ubuntu("OpenWork"),
        version,
        logger: logger as any,
        markOnlineOnConnect: false,
        printQRInTerminal: true,
      });
      const sock = socket;
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", (update: any) => {
        if (typeof update?.qr === "string" && update.qr.trim()) {
          latestQrCode = update.qr.trim();
          connected = false;
        }
        if (update.connection === "open") {
          connected = true;
          latestQrCode = null;
          log.info("whatsapp adapter connected");
        }
        if (update.connection === "close") {
          connected = false;
          const code = (update.lastDisconnect?.error as any)?.output?.statusCode;
          const shouldReconnect = code !== DisconnectReason.loggedOut;
          log.warn({ code, shouldReconnect }, "whatsapp adapter disconnected");
        }
      });
      sock.ev.on("messages.upsert", async (event: any) => {
        const messages = Array.isArray(event?.messages) ? event.messages : [];
        for (const message of messages) {
          const key = message?.key as any;
          const remoteJid = typeof key?.remoteJid === "string" ? key.remoteJid : "";
          if (!remoteJid) continue;
          if (key?.fromMe === true) continue;
          if (!config.groupsEnabled && remoteJid.endsWith("@g.us")) continue;
          const text = extractText(message as WAMessage).trim();
          if (!text) continue;
          await onMessage({
            channel: "whatsapp",
            identityId: identity.id,
            peerId: remoteJid,
            text,
            parts: [{ type: "text", text }],
            raw: message,
          });
        }
      });
      started = true;
      log.info({ authDir }, "whatsapp adapter started");
    },
    async stop() {
      if (!started) return;
      started = false;
      connected = false;
      latestQrCode = null;
      if (socket) {
        try {
          socket.end(undefined);
        } catch {
          // ignore shutdown errors
        }
        socket = null;
      }
      log.info("whatsapp adapter stopped");
    },
    async sendText(peerId: string, text: string) {
      if (!socket) throw new Error("WhatsApp adapter not started");
      const jid = normalizeWhatsAppPeerId(peerId);
      if (!jid) throw new Error("Invalid WhatsApp peerId");
      const chunks = chunkText(text, MAX_TEXT_LENGTH);
      for (const chunk of chunks) {
        await withDeliveryRetry(
          "whatsapp.sendText",
          async () => {
            if (!socket) throw new Error("WhatsApp adapter not started");
            await socket.sendMessage(jid, { text: chunk });
          },
          { logger: log },
        );
      }
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const jid = normalizeWhatsAppPeerId(peerId);
      if (!jid) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            error: "Invalid WhatsApp peerId",
            code: "invalid_peer",
            retryable: false,
          })),
        };
      }

      const partResults: MessageDeliveryResult["partResults"] = [];
      let sentParts = 0;
      for (let index = 0; index < message.parts.length; index += 1) {
        const part = message.parts[index]!;
        try {
          if (part.type === "text") {
            await this.sendText(jid, part.text);
          } else {
            await withDeliveryRetry(
              "whatsapp.sendMedia",
              () => sendMediaPart(jid, part),
              { logger: log },
            );
          }
          sentParts += 1;
          partResults.push({ index, type: part.type, sent: true });
        } catch (error) {
          const classified = classifyDeliveryError(error);
          partResults.push({
            index,
            type: part.type,
            sent: false,
            error: classified.message,
            code: classified.code,
            retryable: classified.retryable,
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
