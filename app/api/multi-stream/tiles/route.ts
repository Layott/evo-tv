import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth/guards";
import { isDeviceClass, tileLimit, TILE_LIMIT } from "@/lib/multi-stream/rules";
import { multiStreamAccess, multiStreamTiles } from "@/lib/multi-stream/service";
import { hit } from "@/lib/playout/rate-limit";

export const dynamic = "force-dynamic";

/** A page refreshes its tiles twice a minute; this leaves room for several tabs and quick swaps (R59). */
const LIMIT_PER_MINUTE = 60;

const idsSchema = z.array(z.string().min(1).max(100)).min(1).max(TILE_LIMIT.desktop);

function refuse(status: number, code: string, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ status: "error", code, message }, { status, headers });
}

/** GET /api/multi-stream/tiles?ids=a,b&device=phone : playback tickets for the tiles, Premium Plus only. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return refuse(401, "AUTH_REQUIRED", "Sign in to watch several streams.");

  const access = await multiStreamAccess(user);
  if (!access.allowed) {
    return refuse(403, "PLAN_REQUIRED", `Watching several streams at once is part of ${access.planName}.`);
  }

  const limited = hit(`multi-stream:${user.id}`, LIMIT_PER_MINUTE, 60_000);
  if (!limited.ok) {
    return refuse(429, "RATE_LIMITED", "Too many changes. Wait a minute and try again.", {
      "Retry-After": String(limited.retryAfterSec),
    });
  }

  const params = req.nextUrl.searchParams;
  const parsed = idsSchema.safeParse([...new Set((params.get("ids") ?? "").split(",").filter(Boolean))]);
  if (!parsed.success) return refuse(422, "VALIDATION_FAILED", "Pick the streams to watch.");

  // The stricter limit unless the client says it is a large screen.
  const requested = params.get("device");
  const device = isDeviceClass(requested) ? requested : "phone";
  if (parsed.data.length > tileLimit(device)) {
    return refuse(422, "TOO_MANY_STREAMS", `This screen shows up to ${tileLimit(device)} streams at once.`);
  }

  const tiles = await multiStreamTiles(user, parsed.data);
  return NextResponse.json({ status: "ok", data: { tiles } }, { headers: { "Cache-Control": "private, no-store" } });
}
