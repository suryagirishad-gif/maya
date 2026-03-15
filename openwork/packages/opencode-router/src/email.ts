import type { Logger } from "pino";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

import type { Config, EmailIdentity } from "./config.js";
import { classifyDeliveryError } from "./delivery.js";
import type { InboundMessagePart, MessageDeliveryResult, OutboundMessagePart } from "./media.js";
import { chunkText } from "./text.js";

export type InboundMessage = {
  channel: "email";
  identityId: string;
  peerId: string;
  text: string;
  parts?: InboundMessagePart[];
  raw: unknown;
};

export type MessageHandler = (message: InboundMessage) => Promise<void> | void;

export type EmailAdapter = {
  name: "email";
  identityId: string;
  maxTextLength: number;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }): Promise<MessageDeliveryResult>;
  sendText(peerId: string, text: string): Promise<void>;
};

const MAX_TEXT_LENGTH = 24_000;
const POLL_INTERVAL_MS = 15_000;

function isEmailAddress(value: string): boolean {
  const v = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

export function createEmailAdapter(
  identity: EmailIdentity,
  config: Config,
  logger: Logger,
  onMessage: MessageHandler,
): EmailAdapter {
  const smtpHost = identity.smtpHost?.trim() ?? "";
  const smtpPort = Math.trunc(Number(identity.smtpPort ?? 0));
  const smtpUser = identity.smtpUser?.trim() ?? "";
  const smtpPass = identity.smtpPass?.trim() ?? "";
  const fromAddress = identity.fromAddress?.trim() ?? "";
  if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) {
    throw new Error("Email SMTP configuration is incomplete");
  }

  const log = logger.child({ channel: "email", identityId: identity.id });
  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: identity.smtpSecure === true,
    auth: {
      user: smtpUser,
      pass: smtpPass,
    },
  });

  let started = false;
  let imap: ImapFlow | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let polling = false;

  const pollInbox = async () => {
    if (!imap || polling) return;
    polling = true;
    try {
      const lock = await imap.getMailboxLock("INBOX");
      try {
        const range = "UNSEEN";
        const messages = imap.fetch(range, { uid: true, source: true, envelope: true });
        for await (const message of messages) {
          const fromAddressValue = message.envelope?.from?.[0]?.address ?? "";
          const fromNameValue = message.envelope?.from?.[0]?.name ?? "";
          const peerId = String(fromAddressValue || "").trim();
          if (!peerId) continue;
          const sourceText = message.source ? Buffer.from(message.source).toString("utf8") : "";
          const text = sourceText.trim() || String(message.envelope?.subject ?? "").trim();
          if (!text) continue;
          await onMessage({
            channel: "email",
            identityId: identity.id,
            peerId,
            text,
            parts: [{ type: "text", text }],
            raw: {
              uid: message.uid,
              from: fromAddressValue,
              fromName: fromNameValue,
              subject: message.envelope?.subject ?? "",
            },
          });
          await imap.messageFlagsAdd(message.uid, ["\\Seen"], { uid: true });
        }
      } finally {
        lock.release();
      }
    } catch (error) {
      log.warn({ error }, "email inbox poll failed");
    } finally {
      polling = false;
    }
  };

  return {
    name: "email",
    identityId: identity.id,
    maxTextLength: MAX_TEXT_LENGTH,
    async start() {
      if (started) return;
      started = true;
      if (identity.imapHost?.trim() && identity.imapUser?.trim() && identity.imapPass?.trim()) {
        imap = new ImapFlow({
          host: identity.imapHost.trim(),
          port: Math.trunc(Number(identity.imapPort ?? 993)) || 993,
          secure: identity.imapSecure !== false,
          auth: {
            user: identity.imapUser.trim(),
            pass: identity.imapPass.trim(),
          },
          logger: false,
        });
        await imap.connect();
        await pollInbox();
        pollTimer = setInterval(() => {
          void pollInbox();
        }, POLL_INTERVAL_MS);
      }
      log.info("email adapter started");
    },
    async stop() {
      if (!started) return;
      started = false;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (imap) {
        try {
          await imap.logout();
        } catch {
          // no-op
        }
      }
      imap = null;
      log.info("email adapter stopped");
    },
    async sendText(peerId: string, text: string) {
      const to = peerId.trim();
      if (!isEmailAddress(to)) throw new Error("Email peerId must be a valid email address");
      const chunks = chunkText(text, MAX_TEXT_LENGTH);
      for (const chunk of chunks) {
        await transporter.sendMail({
          from: fromAddress,
          to,
          subject: "OpenWork message",
          text: chunk,
        });
      }
    },
    async sendMessage(peerId: string, message: { parts: OutboundMessagePart[] }) {
      const to = peerId.trim();
      if (!isEmailAddress(to)) {
        return {
          attemptedParts: message.parts.length,
          sentParts: 0,
          partResults: message.parts.map((part, index) => ({
            index,
            type: part.type,
            sent: false,
            code: "invalid_peer",
            retryable: false,
            error: "Email peerId must be a valid email address",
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
              await transporter.sendMail({
                from: fromAddress,
                to,
                subject: "OpenWork message",
                text: chunk,
              });
            }
          } else {
            await transporter.sendMail({
              from: fromAddress,
              to,
              subject: "OpenWork attachment",
              text: part.caption ?? "",
              attachments: [
                {
                  filename: part.filename ?? part.filePath.split(/[\\/]/).pop() ?? "attachment",
                  path: part.filePath,
                  contentType: part.mimeType ?? undefined,
                },
              ],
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
