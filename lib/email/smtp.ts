import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

/**
 * SMTP transport. Second in line behind Gmail over HTTPS.
 *
 * Locally this is Mailhog on 127.0.0.1:1025. On the DigitalOcean droplet it
 * stays unset: outbound 25, 465 and 587 are blocked on the account, so a
 * configured SMTP host there only adds a long timeout before the send fails.
 * If DigitalOcean ever lifts the block, Gmail SMTP (smtp.gmail.com:465 with an
 * App Password) works here unchanged as a second route.
 *
 * Nothing outside `lib/email/send.ts` may call this file.
 */

export interface SmtpMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (cachedTransporter) return cachedTransporter;
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  const port = Number.parseInt(process.env.SMTP_PORT ?? "1025", 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    // Mailhog has no auth and no TLS by default. Only flip to secure for :465.
    // Real providers (Gmail SMTP on smtp.gmail.com:465) need auth.
    secure: port === 465,
    ignoreTLS: port === 1025,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });
  return cachedTransporter;
}

/** True when an SMTP host is configured. */
export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST);
}

/** Send through SMTP. Throws when SMTP is not configured or the server refuses. */
export async function sendViaSmtp(input: SmtpMessage): Promise<void> {
  const transporter = getTransporter();
  if (!transporter) throw new Error("SMTP is not configured");
  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? "EVO TV <no-reply@evotv.local>",
    to: input.to,
    subject: input.subject,
    html: input.html,
    text: input.text,
    replyTo: input.replyTo,
  });
}
