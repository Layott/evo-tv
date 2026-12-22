import { NextResponse } from "next/server";

import { resolveViewer } from "@/lib/api/playback";
import { accessFor } from "@/lib/access/check";
import { replayUrl } from "@/lib/access/gate";
import { dvrFor } from "@/lib/recordings/service";

/**
 * GET /api/streams/<id>/dvr
 *
 * Whether this live broadcast can be rewound, and from where (owner, 22 December 2026: "Build it all").
 *
 * `{ available: false }` when the stream is not live, is never recorded (the 24/7 channel), or nothing has been
 * recorded yet. Rewinding is watching, so the answer is the same one the live feed gets.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dvr = await dvrFor(id);
  if (!dvr) return NextResponse.json({ available: false });
  const viewer = await resolveViewer();
  const access = await accessFor({ kind: "replay", id: dvr.recordingId }, viewer);
  if (!access.ok) {
    return NextResponse.json({
      available: false,
      ...(access.code === "AUTH_REQUIRED" ? { requiresAuth: true } : {}),
      ...(access.code === "PURCHASE_REQUIRED" ? { requiresPurchase: true } : {}),
      ...(access.code === "PREMIUM_REQUIRED" ? { requiresPremium: true } : {}),
    });
  }
  if (!viewer.holder) return NextResponse.json({ available: false, requiresAuth: true });
  return NextResponse.json({
    available: true,
    url: replayUrl(dvr.recordingId, viewer.holder),
    startedAt: dvr.startedAt,
    durationSec: Math.floor(dvr.durationMs / 1000),
  });
}
