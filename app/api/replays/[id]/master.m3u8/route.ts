import { type NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/guards";
import { getEntitlements } from "@/lib/api/entitlements";
import { filterMaster } from "@/lib/video/master-playlist";
import { readPlaybackTicket } from "@/lib/video/playback-ticket";
import { apiOrigin } from "@/lib/video/playback-url";
import { buildReplayMaster } from "@/lib/recordings/playlist";
import { playableRecording, rungStatsFor } from "@/lib/recordings/service";
import { notFound, playlistResponse } from "@/lib/recordings/http";

/**
 * GET /api/replays/<recordingId>/master.m3u8?k=<ticket>
 *
 * The master playlist of a recording: live rewind while the broadcast runs, the replay once it has ended.
 *
 * Built from the rungs that actually hold the broadcast, then filtered for HD by the same `filterMaster` the live
 * master uses, so 720p and 1080p follow one rule whether a viewer is watching live, rewinding, or watching the
 * replay. The ticket rides in the URL for the same reason as live: the app's native player takes a bare URL.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rec = await playableRecording(id);
  if (!rec) return notFound();

  let hd = readPlaybackTicket(req.nextUrl.searchParams.get("k")).hd;
  if (!hd) {
    const user = await getCurrentUser();
    if (user) hd = (await getEntitlements(user.id, user.role)).hdPlayback;
  }

  const origin = apiOrigin() || req.nextUrl.origin;
  const built = buildReplayMaster(await rungStatsFor(rec.id), (rung) => `${origin}/api/replays/${rec.id}/${rung}.m3u8`);
  if (built.rungs.length === 0) return new NextResponse("Nothing recorded yet", { status: 409 });

  const filtered = filterMaster({ master: built.playlist, originUrl: `${origin}/api/replays/${rec.id}/master.m3u8`, hd });
  if (filtered.keptVariants === 0) {
    return new NextResponse("No rung available at your subscription level", { status: 409 });
  }
  // Never cached: the answer depends on who is asking.
  return playlistResponse(filtered.playlist, false);
}
