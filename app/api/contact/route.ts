import { NextResponse, type NextRequest } from "next/server";

import { isEmailConfigured, sendEmail } from "@/lib/email";
import { log } from "@/lib/log";
import { BOT_CHECK_HEADER, BOT_CHECK_MESSAGES, verifyBotCheck } from "@/lib/bot-check";

/**
 * Public contact form for the marketing site.
 *
 *   POST /api/contact { name, email, message } -> emails the EVO TV inbox
 *
 * A solved bot check travels in the `x-bot-check` header (R68), verified before
 * anything is read or sent.
 *
 * No auth, no DB. Cross-origin (the marketing website is a separate origin),
 * so CORS is allowed for this public, credential-free endpoint.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TO = process.env.CONTACT_TO ?? "evotvng@gmail.com";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": `Content-Type, ${BOT_CHECK_HEADER}`,
};

function esc(s: string): string {
  return s.replace(/[<>&]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&amp;",
  );
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function POST(req: NextRequest) {
  const bot = await verifyBotCheck(req.headers.get(BOT_CHECK_HEADER));
  if (!bot.ok) {
    return NextResponse.json(
      { status: "error", code: bot.code, message: BOT_CHECK_MESSAGES[bot.code], error: BOT_CHECK_MESSAGES[bot.code] },
      { status: 403, headers: CORS },
    );
  }

  const body = (await req.json().catch(() => null)) as {
    name?: unknown;
    email?: unknown;
    message?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400, headers: CORS });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (name.length < 2) {
    return NextResponse.json({ error: "Enter your name." }, { status: 400, headers: CORS });
  }
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Enter a valid email." }, { status: 400, headers: CORS });
  }
  if (message.length < 5) {
    return NextResponse.json({ error: "Tell us a bit more." }, { status: 400, headers: CORS });
  }
  if (message.length > 4000) {
    return NextResponse.json({ error: "Message is too long." }, { status: 400, headers: CORS });
  }

  const subject = `EVO TV contact: ${name}`;
  const text = `From: ${name} <${email}>\n\n${message}`;
  const html = `<p style="margin:0 0 12px"><strong>From:</strong> ${esc(name)} (${esc(email)})</p><p style="white-space:pre-wrap;margin:0">${esc(message)}</p>`;

  if (!isEmailConfigured()) {
    log.warn("contact.not_configured");
    return NextResponse.json(
      { error: "Email is not set up yet. Please try again later." },
      { status: 503, headers: CORS },
    );
  }

  try {
    await sendEmail({ to: TO, subject, text, html, replyTo: email });
  } catch (e) {
    log.warn("contact.send.failed", { error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json(
      { error: "Could not send right now. Try again later." },
      { status: 502, headers: CORS },
    );
  }

  return NextResponse.json({ ok: true }, { headers: CORS });
}
