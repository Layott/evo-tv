import { NextResponse } from "next/server";

import { resolveViewer } from "@/lib/api/playback";
import { dvrFor } from "@/lib/recordings/service";
import { dvrPlaybackUrlFor } from "@/lib/video/playback-url";

/**
 * GET /api/streams/<id>/dvr
 *
 * Whether this live broadcast can be rewound, and from where (owner, 22 December 2026: "Build it all").
 *
 * `{ available: false }` when the stream is not live, is never recorded (the 24/7 channel), or nothing has been
 * recorded yet. Signed out gets `requiresAuth` and no URL, the same rule as the live feed itself: watching needs
 * an account, and rewinding is watching.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const dvr = await dvrFor(id);
  if (!dvr) return NextResponse.json({ available: false });
  const viewer = await resolveViewer();
  if (!viewer.signedIn) return NextResponse.json({ available: false, requiresAuth: true });
  return NextResponse.json({
    available: true,
    url: dvrPlaybackUrlFor(dvr.recordingId, viewer.hd),
    startedAt: dvr.startedAt,
    durationSec: Math.floor(dvr.durationMs / 1000),
  });
}
