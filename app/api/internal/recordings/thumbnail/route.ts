import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { setRecordingThumbnail } from "@/lib/recordings/service";

/**
 * POST /api/internal/recordings/thumbnail { recordingId, storageKey }
 *
 * The frame the recorder grabbed from the broadcast, already in storage at `<prefix>/thumb.jpg`.
 */
export const dynamic = "force-dynamic";

const body = z.object({ recordingId: z.string().min(1).max(64), storageKey: z.string().min(1).max(300) });

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
  }
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid thumbnail", code: "bad_request" }, { status: 400 });
  const result = await setRecordingThumbnail(parsed.data.recordingId, parsed.data.storageKey);
  if (!result.ok) {
    return NextResponse.json(
      { error: "Thumbnail refused", code: result.code },
      { status: result.code === "recording_not_found" ? 404 : 400 },
    );
  }
  return NextResponse.json({ ok: true });
}
