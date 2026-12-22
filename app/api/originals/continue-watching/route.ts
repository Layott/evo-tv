import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/guards";
import { forApi, listContinueWatching } from "@/lib/api/shows";
import { resolveViewer, stripEpisodePlayback } from "@/lib/api/playback";

export const dynamic = "force-dynamic";

/** GET /api/originals/continue-watching?limit=6 - auth required. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const raw = Number(req.nextUrl.searchParams.get("limit") ?? "6");
  const limit = Math.max(1, Math.min(20, Number.isFinite(raw) ? raw : 6));
  const rows = await listContinueWatching(user.id, limit);
  // A lapsed subscription must not keep handing out the premium episode somebody started while it ran.
  const viewer = await resolveViewer();
  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      show: forApi(r.show),
      episode: stripEpisodePlayback(r.episode, r.show, viewer),
    })),
  });
}
