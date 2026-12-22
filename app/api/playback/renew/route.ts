import { NextResponse, type NextRequest } from "next/server";

import { renewMediaToken } from "@/lib/access/check";
import { getSession } from "@/lib/auth/guards";

/**
 * GET /api/playback/renew?t=<old token>
 *
 * A new playback token for the same video, when the one in a player's address has lapsed (a long pause). Only the
 * session the old one was made for gets one, and only while it may still watch. Cookie or bearer.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const headers = { "cache-control": "private, no-store" };
  const refuse = (status: number, code: string, message = "Sign in to keep watching.") =>
    NextResponse.json({ status: "error", code, message }, { status, headers });
  const session = await getSession();
  if (!session?.user) return refuse(401, "AUTH_REQUIRED");
  const renewed = await renewMediaToken(req.nextUrl.searchParams.get("t") ?? "", {
    userId: session.user.id,
    sessionId: session.session.id,
    role: (session.user as { role?: string }).role,
  });
  if (!("token" in renewed)) return refuse(renewed.status, renewed.code, renewed.message);
  return NextResponse.json({ status: "ok", data: { token: renewed.token } }, { headers });
}
