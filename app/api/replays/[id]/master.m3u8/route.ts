import { type NextRequest, NextResponse } from "next/server";

import { filterMaster } from "@/lib/video/master-playlist";
import { apiOrigin } from "@/lib/video/playback-url";
import { buildReplayMaster } from "@/lib/recordings/playlist";
import { playableRecording, rungStatsFor } from "@/lib/recordings/service";
import { notFound, playlistResponse, refused } from "@/lib/recordings/http";
import { replayAccess } from "@/lib/recordings/access";

/**
 * GET /api/replays/<recordingId>/master.m3u8?k=<ticket>
 *
 * The master playlist of a recording: live rewind while the broadcast runs, the replay once it has ended.
 *
 * Built from the rungs that actually hold the broadcast, then filtered for HD by the same `filterMaster` the live
 * master uses, so 720p and 1080p follow one rule whether a viewer is watching live, rewinding, or watching the
 * replay. The ticket rides in the URL for the same reason as live: the app's native player takes a bare URL.
 *
 * Unlike the live master, nobody gets this without proof that they may watch (`replayAccess`): a ticket for this
 * recording or a session, and premium for a premium replay. The rung playlists ask the same.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rec = await playableRecording(id);
  if (!rec) return notFound();

  const access = await replayAccess(rec, req.nextUrl.searchParams.get("k"), req.nextUrl.searchParams.get("t"));
  if (!access.ok) return refused(access);
  const hd = access.hd;

  const origin = apiOrigin() || req.nextUrl.origin;
  const built = buildReplayMaster(await rungStatsFor(rec.id), (rung) => `${origin}/api/replays/${rec.id}/${rung}.m3u8?${access.query}`);
  if (built.rungs.length === 0) return new NextResponse("Nothing recorded yet", { status: 409 });

  const filtered = filterMaster({ master: built.playlist, originUrl: `${origin}/api/replays/${rec.id}/master.m3u8`, hd });
  if (filtered.keptVariants === 0) {
    return new NextResponse("No rung available at your subscription level", { status: 409 });
  }
  // Never cached: the answer depends on who is asking.
  return playlistResponse(filtered.playlist, false);
}
