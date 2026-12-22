import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getSession } from "@/lib/auth/guards";
import {
  applyInvitation,
  INVITE_COOKIE,
  INVITE_TOKEN_PATTERN,
  readInvitationToken,
} from "@/lib/auth/role-grants";
import { roleLabel } from "@/lib/auth/role-catalog";
import { hit } from "@/lib/playout/rate-limit";

/**
 * The invitation link lands here. The token is checked, then held in an
 * http-only cookie for an hour so it survives sign-up and the Google round trip.
 */
const bodySchema = z.object({ token: z.string().regex(INVITE_TOKEN_PATTERN) });

const MESSAGES = {
  INVITE_INVALID: "This invitation link does not work. Ask whoever invited you to send a new one.",
  INVITE_EXPIRED: "This invitation has expired. Ask whoever invited you to send a new one.",
  INVITE_USED: "This invitation has already been used. Sign in to carry on.",
  RATE_LIMITED: "Too many tries. Wait a minute and open the link again.",
} as const;

function refuse(code: keyof typeof MESSAGES, status: number) {
  return NextResponse.json({ status: "error", code, message: MESSAGES[code] }, { status });
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!hit(`invite-open:${ip}`, 10, 60_000).ok) return refuse("RATE_LIMITED", 429);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return refuse("INVITE_INVALID", 422);
  const { token } = parsed.data;

  const state = await readInvitationToken(token);
  if (!state.ok) return refuse(state.code, state.code === "INVITE_INVALID" ? 404 : 410);

  const label = roleLabel(state.role);
  let accepted = false;
  let message = `You are invited as ${label}. Open your account with the email address this link was sent to.`;

  // Somebody already signed in does not sign up again.
  const session = await getSession();
  if (session?.user) {
    const result = await applyInvitation({ userId: session.user.id, token, proof: "other" });
    accepted = result.applied;
    if (result.applied) message = `Your account is now ${roleLabel(result.role)}.`;
    else if (result.reason === "inviter_cannot_grant") message = MESSAGES.INVITE_INVALID;
    else if (session.user.email.toLowerCase() !== state.email) {
      message = `You are invited as ${label}, but this link was sent to a different address. Sign out, then open the link again.`;
    } else {
      message = `You are invited as ${label}. Sign out, open the link again and sign in with your password.`;
    }
  }

  const res = NextResponse.json({ status: "ok", data: { accepted, message } });
  if (!accepted) {
    res.cookies.set(INVITE_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60,
      // Google returns people to the API's host, not the site's.
      ...(process.env.COOKIE_DOMAIN ? { domain: process.env.COOKIE_DOMAIN } : {}),
    });
  }
  return res;
}
