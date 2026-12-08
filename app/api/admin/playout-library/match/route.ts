import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { bad, channelFor } from "@/lib/playout/admin-api";
import { proposeMatches } from "@/lib/playout/episode-match";
import { filesByIds, readLibrary, showTree } from "@/lib/playout/library-store";

/**
 * POST /api/admin/playout-library/match
 *   { streamId, folderId | fileIds, showId, seasonId }
 *
 * Proposes which episode of the season each file is, from the numbers in the
 * file names (001, E01, Ep 1, S01E03). Writes nothing: the admin looks at the
 * proposals, corrects them and confirms through PATCH /api/admin/playout-library.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad("Invalid JSON body");
  const channel = await channelFor(typeof body.streamId === "string" ? body.streamId : null);
  if (!channel) return bad("That channel does not exist.", 404);
  const showId = typeof body.showId === "string" ? body.showId : "";
  const seasonId = typeof body.seasonId === "string" ? body.seasonId : "";
  if (!showId || !seasonId) return bad("Pick a show and a season first.");

  const tree = await showTree(showId);
  const season = tree.seasons.find((s) => s.id === seasonId);
  if (!tree.show || !season) return bad("That season is not part of the show.", 422);

  let files;
  if (Array.isArray(body.fileIds)) {
    files = await filesByIds(channel.id, (body.fileIds as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 5000));
  } else if (typeof body.folderId === "string") {
    files = (await readLibrary(channel.id)).folders.find((f) => f.id === body.folderId)?.files ?? [];
  } else {
    return bad("Send a folderId or fileIds.");
  }

  const proposals = proposeMatches(
    files.map((f) => ({ fileId: f.fileId, name: f.name, relativePath: f.relativePath })),
    tree.episodes.map((e) => ({ id: e.id, seasonNumber: e.seasonNumber, episodeNumber: e.episodeNumber })),
    season.seasonNumber,
  );
  return NextResponse.json({
    show: tree.show,
    season,
    episodes: tree.episodes.filter((e) => e.seasonId === seasonId),
    files: files.map((f, i) => ({ name: f.name, relativePath: f.relativePath, ...proposals[i] })),
  });
}
