import { NextResponse } from "next/server";

import { listChannelVods } from "@/lib/api/vods";
import { resolveViewer, stripVodPlaybackAll } from "@/lib/api/playback";
import { stripViewCount } from "@/lib/api/counts";

/**
 * GET /api/streams/<id>/videos
 *
 * A channel's library, the way a YouTube channel shows it: `replays` (its past broadcasts) and `uploads` (videos
 * an admin filed under it), newest first. Public, like every catalogue list; the playback URLs follow the usual
 * rule (signed in, premium where needed).
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [replays, uploads, viewer] = await Promise.all([
    listChannelVods(id, "replay"),
    listChannelVods(id, "upload"),
    resolveViewer(),
  ]);
  const shape = (list: typeof replays) =>
    stripVodPlaybackAll(list, viewer).map((v) => stripViewCount(v, viewer.admin));
  return NextResponse.json({ replays: shape(replays), uploads: shape(uploads) });
}
