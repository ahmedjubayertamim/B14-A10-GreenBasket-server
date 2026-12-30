import net from "node:net";
import tls from "node:tls";

import { env } from "../config/env.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendEmailResult {
  sent: boolean;
  configured: boolean;
}

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  secure: boolean;
}

const SMTP_TIMEOUT_MS = 10000;

export const getSmtpConfig = (): SmtpConfig | null => {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const password = env.SMTP_PASSWORD?.trim();
  const from = env.SMTP_FROM?.trim();

  if (!host || !user || !password || !from) {
    return null;
  }

  return {
    host,
    port: env.SMTP_PORT,
    user,
    password,
    from,
    secure: env.SMTP_SECURE || env.SMTP_PORT === 465,
  };
};

export const isSmtpConfigured = (): boolean => getSmtpConfig() !== null;

const sanitizeHeader = (value: string): string =>
  value.replace(/[\r\n]+/g, " ").trim();

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const dotStuff = (body: string): string =>
  body.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");

const buildMimeMessage = (from: string, message: EmailMessage): string => {
  const boundary = `gb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const safeFrom = sanitizeHeader(from);
  const safeTo = sanitizeHeader(message.to);
  const safeSubject = sanitizeHeader(message.subject);

  return [
    `From: ${safeFrom}`,
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    dotStuff(message.text),
    "",
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    dotStuff(message.html),
    "",
    `--${boundary}--`,
    "",
  ].join("\r\n");
};

const readSmtpResponse = (
  socket: net.Socket | tls.TLSSocket
): Promise<{ code: number; lines: string[] }> =>
  new Promise((resolve, reject) => {
    let buffer = "";
    const lines: string[] = [];

    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("timeout", onTimeout);
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onTimeout = () => {
      cleanup();
      reject(new Error("SMTP connection timed out"));
    };

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() ?? "";

      for (const line of parts) {
        if (!line) continue;
        lines.push(line);
        // Final line of SMTP reply has space at index 3 (e.g. "250 OK")
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), lines });
          return;
        }
      }
    };

    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("timeout", onTimeout);
  });

const sendCommand = async (
  socket: net.Socket | tls.TLSSocket,
  command: string,
  expectedCodes: number[]
): Promise<void> => {
  socket.write(`${command}\r\n`);
  const response = await readSmtpResponse(socket);
  if (!expectedCodes.includes(response.code)) {
    throw new Error(`SMTP command failed with status ${response.code}`);
  }
};

const extractEmailAddress = (header: string): string => {
  const match = header.match(/<([^>]+)>/);
  return (match ? match[1] : header).trim();
};

const connectSocket = (config: SmtpConfig): Promise<net.Socket | tls.TLSSocket> =>
  new Promise((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    const socket = config.secure
      ? tls.connect({
          host: config.host,
          port: config.port,
          servername: config.host,
          timeout: SMTP_TIMEOUT_MS,
        })
      : net.connect({
          host: config.host,
          port: config.port,
          timeout: SMTP_TIMEOUT_MS,
        });

    socket.once("error", onError);
    socket.once(config.secure ? "secureConnect" : "connect", () => {
      socket.off("error", onError);
      socket.setTimeout(SMTP_TIMEOUT_MS);
      resolve(socket);
    });
  });

const upgradeToTls = (
  plainSocket: net.Socket,
  host: string
): Promise<tls.TLSSocket> =>
  new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket: plainSocket,
      servername: host,
      timeout: SMTP_TIMEOUT_MS,
    });
    tlsSocket.once("error", reject);
    tlsSocket.once("secureConnect", () => {
      tlsSocket.setTimeout(SMTP_TIMEOUT_MS);
      resolve(tlsSocket);
    });
  });

/**
 * Sends a transactional email via SMTP without external dependencies.
 * Never logs credentials, email bodies, or password-reset tokens.
 */
export const sendEmail = async (
  message: EmailMessage
): Promise<SendEmailResult> => {
  const config = getSmtpConfig();
  if (!config) {
    console.warn(
      "SMTP email delivery skipped: SMTP_HOST, SMTP_USER, SMTP_PASSWORD, or SMTP_FROM is not configured."
    );
    return { sent: false, configured: false };
  }

  let socket: net.Socket | tls.TLSSocket | null = null;
  try {
    socket = await connectSocket(config);

    const greeting = await readSmtpResponse(socket);
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting failed with status ${greeting.code}`);
    }

    await sendCommand(socket, "EHLO greenbasket.local", [250]);

    if (!config.secure) {
      await sendCommand(socket, "STARTTLS", [220]);
      socket = await upgradeToTls(socket as net.Socket, config.host);
      await sendCommand(socket, "EHLO greenbasket.local", [250]);
    }

    // AUTH PLAIN (RFC 4616)
    const authPayload = Buffer.from(
      `\0${config.user}\0${config.password}`,
      "utf8"
    ).toString("base64");
    await sendCommand(socket, `AUTH PLAIN ${authPayload}`, [235]);

    const envelopeFrom = extractEmailAddress(config.from);
    const envelopeTo = extractEmailAddress(message.to);
    await sendCommand(socket, `MAIL FROM:<${envelopeFrom}>`, [250]);
    await sendCommand(socket, `RCPT TO:<${envelopeTo}>`, [250, 251]);
    await sendCommand(socket, "DATA", [354]);

    const payload = buildMimeMessage(config.from, message);
    socket.write(`${payload}\r\n.\r\n`);
    const dataResp = await readSmtpResponse(socket);
    if (dataResp.code !== 250) {
      throw new Error(`SMTP DATA failed with status ${dataResp.code}`);
    }

    await sendCommand(socket, "QUIT", [221]).catch(() => {});
    return { sent: true, configured: true };
  } catch (error) {
    console.error(
      "SMTP email delivery failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sent: false, configured: true };
  } finally {
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
  }
};

export const sendPasswordResetEmail = async (
  to: string,
  resetUrl: string
): Promise<SendEmailResult> => {
  const safeUrl = escapeHtml(resetUrl);
  return sendEmail({
    to,
    subject: "Reset your GreenBasket password",
    text: [
      "We received a request to reset your GreenBasket password.",
      "",
      "Use the link below within 1 hour to choose a new password:",
      resetUrl,
      "",
      "If you did not request a password reset, you can safely ignore this email.",
    ].join("\n"),
    html: [
      '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#111827;">',
      '<h2 style="color:#15803d;margin:0 0 12px;">Reset your GreenBasket password</h2>',
      '<p style="margin:0 0 16px;line-height:1.5;">We received a request to reset your password. Click the button below within <strong>1 hour</strong> to choose a new password.</p>',
      `<p style="margin:24px 0;"><a href="${safeUrl}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:6px;">Reset password</a></p>`,
      '<p style="margin:0 0 8px;font-size:13px;color:#4b5563;">Or copy and paste this link into your browser:</p>',
      `<p style="margin:0 0 16px;font-size:12px;word-break:break-all;color:#374151;">${safeUrl}</p>`,
      '<p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, you can safely ignore this email.</p>',
      "</div>",
    ].join(""),
  });
};
