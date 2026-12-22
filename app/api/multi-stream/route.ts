import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/guards";
import { parseMaxRating } from "@/lib/api/maturity";
import { multiStreamHome } from "@/lib/multi-stream/service";

export const dynamic = "force-dynamic";

/** GET /api/multi-stream : public. Who may use it, the tile limits and what is live. No playback URLs. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  const data = await multiStreamHome(user, parseMaxRating(req.nextUrl.searchParams.get("maxRating")));
  return NextResponse.json({ status: "ok", data }, { headers: { "Cache-Control": "private, no-store" } });
}
