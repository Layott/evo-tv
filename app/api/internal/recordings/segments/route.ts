import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { recordSegments } from "@/lib/recordings/service";

/**
 * POST /api/internal/recordings/segments
 * { recordingId, segments: [{ rung, seq, sourceName, sourceNumber, durationMs, bytes, discontinuity, programDateTime, storageKey }] }
 *
 * The recorder reports segments it has already copied to storage. Idempotent, so a retried batch is harmless.
 */
export const dynamic = "force-dynamic";

const segment = z.object({
  rung: z.string().min(1).max(8),
  seq: z.number().int().min(0).max(10_000_000),
  sourceName: z.string().min(1).max(200),
  sourceNumber: z.number().int().min(0),
  // nginx cuts 2 s fragments; anything past a minute is not a fragment this pipeline makes.
  durationMs: z.number().int().min(1).max(60_000),
  bytes: z.number().int().min(0).max(200_000_000),
  discontinuity: z.boolean(),
  programDateTime: z.string().datetime().nullable(),
  storageKey: z.string().min(1).max(300),
});
const body = z.object({
  recordingId: z.string().min(1).max(64),
  segments: z.array(segment).max(500),
});

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
  }
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid segments", code: "bad_request" }, { status: 400 });
  }
  const result = await recordSegments(parsed.data.recordingId, parsed.data.segments);
  if (!result.ok) {
    const status = result.code === "recording_not_found" ? 404 : result.code === "recording_closed" ? 409 : 400;
    return NextResponse.json({ error: result.message, code: result.code }, { status });
  }
  return NextResponse.json({ ok: true, accepted: result.accepted });
}
