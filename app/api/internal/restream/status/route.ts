import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { buildPushUrl } from "@/lib/restream/platforms";
import { redactSecrets } from "@/lib/restream/plan";
import { plainKey } from "@/lib/restream/store";

/**
 * POST /api/internal/restream/status
 * { destinationId, status: starting|running|retrying|stopped|error, error? }
 *
 * The relay reports transitions, not heartbeats. This is machine state, not an
 * operator's edit, so it is not an audit row; the operator's own writes are.
 * Any error text is scrubbed of the destination's key before it is stored,
 * because ffmpeg echoes the URL it was given.
 */
export const dynamic = "force-dynamic";

const STATUSES = ["starting", "running", "retrying", "stopped", "error"] as const;

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const body = (await req.json().catch(() => null)) as { destinationId?: unknown; status?: unknown; error?: unknown } | null;
  if (!body || typeof body.destinationId !== "string" || !STATUSES.includes(body.status as (typeof STATUSES)[number])) {
    return NextResponse.json({ error: "destinationId and a valid status are required" }, { status: 400 });
  }
  const row = (
    await db.select().from(schema.streamDestinations).where(eq(schema.streamDestinations.id, body.destinationId)).limit(1)
  )[0];
  if (!row) return NextResponse.json({ ok: true, ignored: true });

  const status = body.status as (typeof STATUSES)[number];
  const now = new Date().toISOString();
  let error: string | null = null;
  if (typeof body.error === "string" && body.error) {
    const secrets: string[] = [];
    try {
      const k = plainKey(row);
      secrets.push(k, buildPushUrl(row.ingestUrl, k));
    } catch {
      // Unreadable key: nothing to scrub with, and nothing it could leak.
    }
    error = redactSecrets(body.error, secrets).slice(0, 300);
  }

  await db
    .update(schema.streamDestinations)
    .set({
      lastStatus: status,
      lastError: status === "running" || status === "starting" ? null : error ?? row.lastError,
      lastStartedAt: status === "running" && row.lastStatus !== "running" ? now : row.lastStartedAt,
      lastStatusAt: now,
    })
    .where(eq(schema.streamDestinations.id, row.id));
  return NextResponse.json({ ok: true });
}
