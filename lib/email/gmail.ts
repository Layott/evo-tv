import "server-only";
import crypto from "node:crypto";

/**
 * Gmail over HTTPS: the email transport EVO TV actually uses.
 *
 * The owner's decision (11 June 2026, restated 30 November 2026) is free Gmail
 * through the EVO TV inbox, no paid provider. SMTP cannot carry it from the
 * server: DigitalOcean blocks outbound 25, 465 and 587 on new accounts
 * (measured from the droplet on 30 November 2026, all three time out). Gmail's
 * own REST API is plain HTTPS on 443, which is not blocked, and it sends from
 * the same inbox with the same daily limits as the web client.
 *
 * Credentials are an OAuth client plus a refresh token for the scope
 * `gmail.send`, minted once by `pnpm email:authorize`. The refresh token is
 * revoked when the Gmail password changes or the access is removed in the
 * Google account, and every send then fails with `invalid_grant`; the error
 * says to run the authorize script again.
 *
 * Nothing outside `lib/email/send.ts` may call this file. `sendEmail` is the
 * one door, and `tests/unit/email-one-door.test.ts` fails the build otherwise.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const TIMEOUT_MS = 15_000;
/** Refresh this long before Google's stated expiry, so a send never races it. */
const EXPIRY_MARGIN_MS = 60_000;

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export interface GmailMessage {
  /** `Name <address>`. Must be the authorised Gmail account, or Gmail rewrites it. */
  from?: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

export class GmailError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "GmailError";
  }
}

/** The environment to read credentials from; `process.env` unless a caller passes its own. */
export type GmailEnv = Record<string, string | undefined>;

interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

function credentials(env: GmailEnv = process.env): GmailCredentials | null {
  const clientId = env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
  const refreshToken = env.GMAIL_REFRESH_TOKEN?.trim();
  if (!clientId || !clientSecret || !refreshToken) return null;
  return { clientId, clientSecret, refreshToken };
}

/** All three of client id, client secret and refresh token are set. */
export function isGmailConfigured(env: GmailEnv = process.env): boolean {
  return credentials(env) !== null;
}

// ------------------------------------------------------------------- MIME

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

function assertNoLineBreak(name: string, value: string): void {
  // A CR or LF in a header value starts a new header: that is header injection,
  // and the contact form passes a visitor-typed address as Reply-To.
  if (/[\r\n]/.test(value)) {
    throw new GmailError(`Refusing to send: ${name} contains a line break`, "header_injection");
  }
}

/**
 * RFC 2047 encoded words for a header value that is not plain ASCII. Each word
 * carries at most 45 bytes of UTF-8 (60 base64 characters, inside the 75
 * character limit) and is cut on code point boundaries, so a multi-byte
 * character is never split across two words.
 */
export function encodeHeaderValue(value: string): string {
  if (PRINTABLE_ASCII.test(value)) return value;
  const words: string[] = [];
  let chunk = "";
  for (const ch of value) {
    if (chunk && Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words
    .map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`)
    .join("\r\n ");
}

/** `Name <addr>` with the display name quoted or encoded; a bare address as is. */
export function encodeAddress(value: string): string {
  const match = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(value);
  if (!match) return value.trim();
  const name = match[1].replace(/^"(.*)"$/, "$1");
  const address = match[2];
  if (!name) return `<${address}>`;
  if (PRINTABLE_ASCII.test(name)) return `"${name.replace(/["\\]/g, "\\$&")}" <${address}>`;
  return `${encodeHeaderValue(name)} <${address}>`;
}

function base64Lines(content: string): string {
  const b64 = Buffer.from(content, "utf8").toString("base64");
  return (b64.match(/.{1,76}/g) ?? [""]).join("\r\n");
}

/**
 * The RFC 5322 message Gmail's `messages.send` takes, before base64url. Text and
 * HTML go as multipart/alternative so a client that cannot render HTML still
 * shows the code; HTML alone when no text is given.
 */
export function buildMimeMessage(
  msg: GmailMessage,
  opts: { boundary?: string; date?: Date } = {},
): string {
  for (const [name, value] of [
    ["From", msg.from],
    ["To", msg.to],
    ["Reply-To", msg.replyTo],
    ["Subject", msg.subject],
  ] as const) {
    if (value !== undefined) assertNoLineBreak(name, value);
  }
  if (!msg.to.trim()) throw new GmailError("Refusing to send: no recipient", "no_recipient");

  const headers: string[] = [];
  if (msg.from) headers.push(`From: ${encodeAddress(msg.from)}`);
  headers.push(`To: ${encodeAddress(msg.to)}`);
  if (msg.replyTo) headers.push(`Reply-To: ${encodeAddress(msg.replyTo)}`);
  headers.push(`Subject: ${encodeHeaderValue(msg.subject)}`);
  headers.push(`Date: ${(opts.date ?? new Date()).toUTCString()}`);
  headers.push("MIME-Version: 1.0");

  const htmlPart = [
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(msg.html),
  ].join("\r\n");

  if (!msg.text) {
    return [...headers, htmlPart].join("\r\n");
  }

  const boundary = opts.boundary ?? `evotv_${crypto.randomBytes(12).toString("hex")}`;
  const textPart = [
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(msg.text),
  ].join("\r\n");
  return [
    ...headers,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    textPart,
    `--${boundary}`,
    htmlPart,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

// ------------------------------------------------------------------ token

let cachedToken: { value: string; expiresAt: number } | null = null;
let inflight: Promise<string> | null = null;

/** Tests only: forget the cached access token. */
export function resetGmailTokenCache(): void {
  cachedToken = null;
  inflight = null;
}

async function refreshAccessToken(creds: GmailCredentials): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: unknown;
    expires_in?: unknown;
    error?: unknown;
  };
  if (!res.ok || typeof data.access_token !== "string") {
    const code = typeof data.error === "string" ? data.error : `http_${res.status}`;
    if (code === "invalid_grant") {
      throw new GmailError(
        "Gmail refused the refresh token (invalid_grant). It is revoked when the Gmail password " +
          "changes or the access is removed; run `pnpm email:authorize` again.",
        code,
      );
    }
    throw new GmailError(`Gmail token refresh failed (${code})`, code);
  }
  const lifetimeSec = typeof data.expires_in === "number" ? data.expires_in : 3600;
  cachedToken = { value: data.access_token, expiresAt: Date.now() + lifetimeSec * 1000 };
  return data.access_token;
}

async function accessToken(creds: GmailCredentials, force = false): Promise<string> {
  if (!force && cachedToken && cachedToken.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
    return cachedToken.value;
  }
  // One refresh at a time: an announcement mails everyone in a loop, and a
  // stampede of identical refreshes buys nothing.
  if (!inflight) {
    inflight = refreshAccessToken(creds).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

// ------------------------------------------------------------------- send

/**
 * Send one message through the Gmail API. Throws `GmailError` on refusal;
 * `sendEmail` decides what to do next.
 */
export async function sendViaGmail(
  msg: GmailMessage,
  env: GmailEnv = process.env,
): Promise<{ id: string }> {
  const creds = credentials(env);
  if (!creds) throw new GmailError("Gmail is not configured", "not_configured");

  const from = msg.from ?? env.GMAIL_FROM?.trim() ?? undefined;
  const raw = Buffer.from(buildMimeMessage({ ...msg, from: from || undefined }), "utf8").toString(
    "base64url",
  );

  const post = (token: string) =>
    fetch(SEND_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  let res = await post(await accessToken(creds));
  if (res.status === 401) {
    // Revoked or expired early: one forced refresh, then give up.
    res = await post(await accessToken(creds, true));
  }

  const data = (await res.json().catch(() => ({}))) as {
    id?: unknown;
    error?: { status?: unknown; message?: unknown };
  };
  if (!res.ok) {
    const status = typeof data.error?.status === "string" ? data.error.status : `http_${res.status}`;
    const detail = typeof data.error?.message === "string" ? `: ${data.error.message}` : "";
    throw new GmailError(`Gmail send failed (${status})${detail}`, status);
  }
  return { id: typeof data.id === "string" ? data.id : "unknown" };
}
