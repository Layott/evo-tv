import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import { requestOrigin } from "@/lib/api/audit-diff";
import { hit } from "@/lib/playout/rate-limit";

export const dynamic = "force-dynamic";

const LIMIT_PER_MINUTE = 10;

const body = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
});

/**
 * Public: does this address have an account? The sign-in screen asks it to show
 * the password step or the create account step. Sign-up already reveals the
 * same fact, so the limit per address is what stops a list being run through it.
 */
export async function POST(req: NextRequest) {
  const { ip } = requestOrigin(req.headers);
  const limit = hit(`email-status:${ip ?? "unknown"}`, LIMIT_PER_MINUTE, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { status: "error", code: "RATE_LIMITED", message: "Too many tries. Wait a minute." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { status: "error", code: "VALIDATION_FAILED", message: "Enter a valid email." },
      { status: 422 },
    );
  }

  // Better Auth stores addresses lower cased, as parsed above.
  const [row] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.email, parsed.data.email))
    .limit(1);

  return NextResponse.json(
    { status: "ok", data: { exists: Boolean(row) } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
