import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, gte, lte } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/guards";
import { getEntitlements } from "@/lib/api/entitlements";

const querySchema = z.object({
  placement: z
    .enum([
      "home_banner",
      "stream_preroll",
      "mid_roll",
      "live_filler",
      "sidebar",
      "between_content",
    ])
    .default("home_banner"),
});

/**
 * GET /api/ads/serve?placement=<slot>
 *
 * Returns ONE active, in-window ad for the requested placement. Weights
 * bias selection toward higher-weight rows. Public - no auth.
 *
 * Round-trip with the admin ads-manager: admin creates / activates a row,
 * this endpoint surfaces it on the client, and /api/ads/impression bumps
 * `impressions`. Click goes through /api/ads/click then redirects.
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }

  // A plan without ads is served none, whichever screen asks. The off-air
  // filler is the channel's own loop and not an advertisement (owner, 7
  // December 2026), so it stays.
  if (parsed.data.placement !== "live_filler") {
    const user = await getCurrentUser();
    if (user && (await getEntitlements(user.id, user.role)).adFree) {
      return NextResponse.json({ ad: null }, { headers: { "Cache-Control": "no-store" } });
    }
  }

  const nowIso = new Date().toISOString();
  const rows = await db
    .select()
    .from(schema.ads)
    .where(
      and(
        eq(schema.ads.placement, parsed.data.placement),
        eq(schema.ads.active, true),
        lte(schema.ads.startAt, nowIso),
        gte(schema.ads.endAt, nowIso),
      ),
    );

  /*
   * A row with no creative cannot be shown, and picking one is worse than
   * picking nothing: the caller gets an ad, renders an empty player and stops
   * looking. One saved without a file is exactly how the dropped-feed filler
   * came to show a black screen.
   */
  const playable = rows.filter((r) => r.mediaUrl.trim().length > 0);

  if (playable.length === 0) {
    return NextResponse.json(
      { ad: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // Weighted random selection.
  const totalWeight = playable.reduce((acc, r) => acc + Math.max(1, r.weight), 0);
  let pick = Math.random() * totalWeight;
  let chosen = playable[0];
  for (const r of playable) {
    pick -= Math.max(1, r.weight);
    if (pick <= 0) {
      chosen = r;
      break;
    }
  }

  return NextResponse.json(
    { ad: chosen },
    { headers: { "Cache-Control": "no-store" } },
  );
}
