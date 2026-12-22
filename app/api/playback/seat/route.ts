import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getSession } from "@/lib/auth/guards";
import { claimSeat, releaseSeat } from "@/lib/playback/seats";
import { rememberViewerCode } from "@/lib/playback/viewer-code";
import { noteRequest } from "@/lib/restream-watch/activity";
import { SCREEN_LIMIT, screenLimitMessage } from "@/lib/playback/model";

/**
 * A player's screen. POST when it starts playing and every few seconds after; DELETE when it stops.
 *
 * The account and the sign-in come from the session alone. The only thing the client says is which device it is.
 * A signed-out caller has no account to count against and no code to show.
 */
export const dynamic = "force-dynamic";

const body = z.object({ deviceId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) });

const invalid = () =>
  NextResponse.json({ status: "error", code: "VALIDATION_FAILED", message: "That request was not valid." }, { status: 422 });

async function read(req: NextRequest) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return null;
  const session = await getSession();
  return {
    deviceId: parsed.data.deviceId,
    owner: session?.user
      ? {
          userId: session.user.id,
          role: (session.user as { role?: string | null }).role,
          sessionId: session.session.id,
        }
      : null,
  };
}

export async function POST(req: NextRequest) {
  const request = await read(req);
  if (!request) return invalid();
  const { owner, deviceId } = request;
  if (!owner) return NextResponse.json({ status: "ok", data: { code: null } });

  noteRequest(req.headers, owner.userId, "beat");
  const seat = await claimSeat(owner, deviceId);
  if (!seat.ok) {
    return NextResponse.json(
      { status: "error", code: SCREEN_LIMIT, message: screenLimitMessage(seat.limit) },
      { status: 409 },
    );
  }
  // A code that cannot be written down is not shown; it never stops the video.
  const code = await rememberViewerCode(owner.userId, owner.sessionId).catch(() => null);
  return NextResponse.json({ status: "ok", data: { code } });
}

export async function DELETE(req: NextRequest) {
  const request = await read(req);
  if (!request) return invalid();
  if (request.owner) await releaseSeat(request.owner, request.deviceId);
  return NextResponse.json({ status: "ok", data: {} });
}
