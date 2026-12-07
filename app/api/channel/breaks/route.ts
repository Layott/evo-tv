import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/guards";
import { readResolvedChannelBreaks } from "@/lib/channel-breaks";
import { legacyFields } from "@/lib/channel-breaks-shape";
import { getEntitlements } from "@/lib/api/entitlements";

/**
 * GET /api/channel/breaks[?streamId=...]
 *
 * Everything the player needs to run the channel's rhythm: when to take a
 * break, which on-air cards to show and how often, whether to cover a dropped
 * feed, and whether this particular viewer has paid for none of the ads.
 *
 * With `streamId`, the on-air cards are the ones in force for that stream: its
 * own if the operator gave it some, otherwise the channel's. `source` says
 * which. The rule is `resolveOnAir`, shared with the admin preview.
 *
 * `adFree` is decided here rather than in the browser. A client that decides
 * for itself whether to show ads is a client that can be told not to.
 *
 * Not cached: the answer differs per viewer, and the whole point of the flag
 * is that an admin can change the rhythm without a deploy.
 */
export async function GET(req: NextRequest) {
  const streamId = req.nextUrl.searchParams.get("streamId")?.slice(0, 200) || null;
  const user = await getCurrentUser();
  const [breaks, entitlements] = await Promise.all([
    readResolvedChannelBreaks(streamId),
    getEntitlements(user?.id, user?.role),
  ]);

  return NextResponse.json(
    {
      ...breaks,
      // The names the shipped apps read. See `legacyFields`.
      ...legacyFields(breaks),
      adFree: entitlements.adFree,
      // Sent so the player can say why the ads stopped, rather than a viewer
      // wondering whether it is broken.
      signedIn: Boolean(user),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
