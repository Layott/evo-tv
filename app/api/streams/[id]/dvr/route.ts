import { NextResponse } from "next/server";

import { resolveViewer } from "@/lib/api/playback";
import { decide } from "@/lib/access/rules";
import { replayUrl } from "@/lib/access/gate";
import { dvrFor, getRecording } from "@/lib/recordings/service";
import { recordingGate } from "@/lib/recordings/access";
import { dvrPlaybackUrlFor } from "@/lib/video/playback-url";

/**
 * GET /api/streams/<id>/dvr
 *
 * Whether this live broadcast can be rewound, and from where (owner, 22 December 2026: "Build it all").
 *
 * `{ available: false }` when the stream is not live, is never recorded (the 24/7 channel), or nothing has been
 * recorded yet. Signed out gets `requiresAuth` and no URL, the same rule as the live feed itself: watching needs
 * an account, and rewinding is watching. A premium broadcast is rewound by premium viewers only, the same as the
 * replay it becomes.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dvr = await dvrFor(id);
  if (!dvr) return NextResponse.json({ available: false });
  const viewer = await resolveViewer();
  if (!viewer.signedIn) return NextResponse.json({ available: false, requiresAuth: true });
  const rec = await getRecording(dvr.recordingId);
  if (!rec) return NextResponse.json({ available: false });
  const sale = decide(viewer.book, { type: "stream", id });
  if (sale.paid) {
    if (!sale.allowed || !viewer.holder) return NextResponse.json({ available: false, requiresPurchase: true });
  } else if ((await recordingGate(rec)).premium && !viewer.premium) {
    return NextResponse.json({ available: false, requiresPremium: true });
  }
  return NextResponse.json({
    available: true,
    url: sale.paid ? replayUrl(dvr.recordingId, viewer.holder!) : dvrPlaybackUrlFor(dvr.recordingId, viewer),
    startedAt: dvr.startedAt,
    durationSec: Math.floor(dvr.durationMs / 1000),
  });
}
