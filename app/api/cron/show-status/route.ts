import { NextResponse, type NextRequest } from "next/server";

import { refreshAllShowStatuses } from "@/lib/api/show-state";

/**
 * Show status, worked out again for every show. `deploy/cron.sh show-status`,
 * hourly. A show is "on the channel" while the 24/7 schedule still has one of its
 * programmes ahead, and that stops being true with the clock rather than with a
 * write. Derived state, not an admin change, so no audit row (the same as every
 * other `refreshShowStatus` call).
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const result = await refreshAllShowStatuses();
  return NextResponse.json(result);
}
