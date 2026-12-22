import { NextResponse, type NextRequest } from "next/server";

import { getShowById, listEpisodesForSeason } from "@/lib/api/shows";
import { resolveViewer, stripEpisodePlayback } from "@/lib/api/playback";

export const dynamic = "force-dynamic";

/**
 * GET /api/seasons/[id]/episodes - episodes in a single season, ordered.
 *
 * The video URL is in the answer only for a viewer who may watch that episode, so the answer depends on who asks
 * and must never sit in a shared cache.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "invalid_season_id" }, { status: 400 });
  }
  const [episodes, viewer] = await Promise.all([listEpisodesForSeason(id), resolveViewer()]);
  const show = episodes[0] ? await getShowById(episodes[0].showId) : null;
  return NextResponse.json(
    {
      // A deleted show has no episodes to hand out.
      episodes: show ? episodes.map((e) => stripEpisodePlayback(e, show, viewer)) : [],
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
