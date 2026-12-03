import "server-only";

import { log } from "@/lib/log";
import { isGmailConfigured, sendViaGmail } from "./gmail";
import { isSmtpConfigured, sendViaSmtp } from "./smtp";

/**
 * The one door for email. Every message EVO TV sends, sign-in codes, password
 * resets, waitlist links, the contact form, receipts, announcements, goes
 * through `sendEmail`. Routes never touch a transport directly; the one-door
 * test (`tests/unit/email-one-door.test.ts`) fails the build if one does.
 *
 * Transports are tried in order, and the first that accepts wins:
 *
 *   1. Gmail over HTTPS, the EVO TV inbox (the owner's choice, and the only
 *      route DigitalOcean does not block)
 *   2. SMTP (Mailhog locally; Gmail SMTP if DigitalOcean ever lifts its block)
 *
 * A configured transport that fails is logged and the next one is tried, so a
 * revoked token is visible in the log without silently losing the message. If
 * every configured transport fails, `sendEmail` throws. With none configured it
 * logs instead of sending, which is how local development reads its codes; in
 * production that log line carries no message body, because the body holds
 * sign-in codes and reset links.
 *
 * No paid email provider, by the owner's decision (11 June 2026, restated
 * 30 November 2026).
 */

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

interface Transport {
  name: "gmail" | "smtp";
  configured: () => boolean;
  send: (msg: SendEmailParams) => Promise<string>;
}

const TRANSPORTS: readonly Transport[] = [
  {
    name: "gmail",
    configured: () => isGmailConfigured(),
    send: async (msg) => (await sendViaGmail(msg)).id,
  },
  {
    name: "smtp",
    configured: () => isSmtpConfigured(),
    send: async (msg) => {
      await sendViaSmtp(msg);
      return `smtp_${Date.now()}`;
    },
  },
];

/** Names of the transports that are configured, in the order they are tried. */
export function configuredEmailTransports(): string[] {
  return TRANSPORTS.filter((t) => t.configured()).map((t) => t.name);
}

/** True when at least one real transport is configured. */
export function isEmailConfigured(): boolean {
  return TRANSPORTS.some((t) => t.configured());
}

export async function sendEmail(
  params: SendEmailParams,
): Promise<{ id: string; via: string }> {
  const { to, subject } = params;
  const ready = TRANSPORTS.filter((t) => t.configured());

  if (ready.length === 0) {
    if (process.env.NODE_ENV === "production") {
      log.warn("email.not_configured", { to, subject });
    } else {
      // Local development reads its codes out of the server log.
      log.info("email.send.console_fallback", { to, subject, preview: params.text ?? params.html });
    }
    return { id: `console_${Date.now()}`, via: "console" };
  }

  let lastError = "no transport accepted the message";
  for (const transport of ready) {
    try {
      const id = await transport.send(params);
      log.info("email.send.ok", { to, subject, id, via: transport.name });
      return { id, via: transport.name };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      log.warn("email.send.failed", { to, subject, via: transport.name, error: lastError });
    }
  }
  throw new Error(`Email send failed: ${lastError}`);
}
