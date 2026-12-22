import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { isAgentRequest } from "@/lib/restream/agent-auth";
import { reportTelegram, telegramPlan } from "@/lib/restream-watch/telegram";

/** The Telegram worker (deploy/restream-watch/telegram). GET: what to look for. POST: what it found. */
export const dynamic = "force-dynamic";

const forbidden = () => NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
const body = z.object({
  hits: z
    .array(
      z.object({
        chat: z.string().regex(/^[A-Za-z0-9_]{3,64}$/),
        messageId: z.number().int().positive(),
        text: z.string().max(1000),
        needle: z.string().max(100),
        image: z.string().max(1_000_000).optional(),
      }),
    )
    .max(50),
});

export async function GET(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) return forbidden();
  return NextResponse.json(await telegramPlan());
}

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) return forbidden();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "bad_request" }, { status: 400 });
  return NextResponse.json({ ok: true, alerted: await reportTelegram(parsed.data.hits) });
}
