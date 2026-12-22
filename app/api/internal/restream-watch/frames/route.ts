import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { isAgentRequest } from "@/lib/restream/agent-auth";
import { addFrame } from "@/lib/restream-watch/frames";
import { activeWatches } from "@/lib/restream-watch/watcher";

/**
 * The frame worker (deploy/restream/framer.mjs). GET: which channels to take a picture of now, only while a watched
 * window is open. POST: one picture of our own feed.
 */
export const dynamic = "force-dynamic";

const MAX_STREAMS = 3;
const forbidden = () => NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
const body = z.object({ streamId: z.string().min(1).max(64), jpeg: z.string().min(1).max(2_000_000) });

export async function GET(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) return forbidden();
  const { watches, liveStreamIds } = await activeWatches();
  if (watches.length === 0) return NextResponse.json({ streams: [] });
  // The watched channels first, then whatever else is live: an event is not always tied to one channel.
  const watched = watches.filter((w) => w.kind === "stream").map((w) => w.targetId);
  const streams = [...new Set([...watched.filter((id) => liveStreamIds.includes(id)), ...liveStreamIds])];
  return NextResponse.json({ streams: streams.slice(0, MAX_STREAMS) });
}

export async function POST(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) return forbidden();
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "bad_request" }, { status: 400 });
  try {
    await addFrame(parsed.data.streamId, Buffer.from(parsed.data.jpeg, "base64"));
  } catch {
    return NextResponse.json({ error: "Not a picture", code: "bad_picture" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
