import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { finalizeRecording } from "@/lib/recordings/service";

/**
 * POST /api/internal/recordings/finalize { recordingId }
 *
 * The recorder has sent every segment of a broadcast that is over. Publishes the replay, or discards a recording
 * too short to be one. Idempotent.
 */
export const dynamic = "force-dynamic";

const body = z.object({ recordingId: z.string().min(1).max(64) });

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
  }
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "bad_request" }, { status: 400 });
  const result = await finalizeRecording(parsed.data.recordingId, "recorder");
  if (result.status === "not_found") {
    return NextResponse.json({ error: "No such recording", code: "recording_not_found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, ...result });
}
