import "server-only";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { setCookieCache, setSessionCookie } from "better-auth/cookies";
import { log } from "@/lib/log";
import type { Proof } from "./invite-proof";

const PASSWORD_PATHS = ["/sign-in/email", "/sign-up/email"];
const CODE_PATH = "/email-otp/verify-email";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * When sign-in waits for a confirmed address there is no session yet, but the
 * password has just been set (sign-up) or matched (refused sign-in). With the
 * emailed link's token that is proof enough, and `mayApply` still decides.
 */
async function applyWithoutSession(ctx: HookContext) {
  const { INVITE_COOKIE, applyInvitation } = await import("./role-grants");
  const token = ctx.getCookie(INVITE_COOKIE);
  if (!token) return;
  const returned = ctx.context.returned;
  let userId: string | undefined;
  if (ctx.path === "/sign-up/email" && !(returned instanceof Error)) {
    userId = (returned as { user?: { id?: string } } | undefined)?.user?.id;
  } else if (
    ctx.path === "/sign-in/email" &&
    returned instanceof APIError &&
    returned.body?.code === "EMAIL_NOT_VERIFIED"
  ) {
    const email = (ctx.body as { email?: string } | undefined)?.email?.toLowerCase();
    if (email) userId = (await ctx.context.internalAdapter.findUserByEmail(email))?.user.id;
  }
  if (userId) await applyInvitation({ userId, token, proof: "password" });
}

/**
 * After anybody signs up or in: apply a role invitation waiting for them.
 * Called from the one `hooks.after` in lib/auth/index.ts.
 *
 * Also rewrites the session cookie, which caches the user for five minutes and
 * would otherwise keep saying "user" to the person who was just made staff.
 * Never fails a sign-in.
 */
export async function applyInvitationAfter(ctx: HookContext): Promise<void> {
  try {
    const fresh = ctx.context.newSession;
    let current = fresh;
    let proof: Proof = PASSWORD_PATHS.includes(ctx.path) ? "password" : "other";

    if (ctx.path === CODE_PATH) {
      if (ctx.context.returned instanceof Error) return;
      current = fresh ?? (await getSessionFromCtx(ctx));
      const verified = (ctx.body as { email?: string } | undefined)?.email?.toLowerCase();
      // Only the account that is signed in and was just verified counts.
      if (!current || current.user.email !== verified) return;
      // The code proves the inbox, whether it signed them in or they already were.
      proof = "inbox_code_in_session";
    }
    if (!current) {
      await applyWithoutSession(ctx);
      return;
    }

    // Loaded here, like the other auth hooks, so importing the auth config stays light.
    const { applyInvitation, INVITE_COOKIE } = await import("./role-grants");
    const result = await applyInvitation({
      userId: current.user.id,
      token: ctx.getCookie(INVITE_COOKIE),
      proof,
    });
    if (!result.applied) return;

    const data = { session: current.session, user: { ...current.user, role: result.role } };
    const rememberMe = (ctx.body as { rememberMe?: boolean } | undefined)?.rememberMe;
    if (fresh) await setSessionCookie(ctx, data, rememberMe === false);
    else await setCookieCache(ctx, data, false);
  } catch (err) {
    log.error("role.invite.apply_failed", {
      path: ctx.path,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
