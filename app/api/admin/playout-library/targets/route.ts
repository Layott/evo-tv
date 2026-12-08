import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { searchShows, showTree } from "@/lib/playout/library-store";

/**
 * GET /api/admin/playout-library/targets?q=text         shows by title
 * GET /api/admin/playout-library/targets?showId=...     one show's seasons and episodes
 *
 * What a library file can be mapped to. Read-only; room: editorial.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const q = req.nextUrl.searchParams;
  const showId = q.get("showId");
  if (showId) return NextResponse.json(await showTree(showId));
  return NextResponse.json({ shows: await searchShows(q.get("q") ?? "") });
}
