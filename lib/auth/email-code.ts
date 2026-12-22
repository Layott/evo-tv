import "server-only";
import { APIError } from "better-auth/api";

/**
 * The sign-up code's rules. An email and password account is not usable until
 * its code is entered (owner, 22 December 2026: "send a code when they sign up
 * for them to input as part of sign up process"). Better Auth makes, checks and
 * expires the code; what is here is what it does not do by itself.
 */
export const CODE_LIFETIME_SEC = 600;
export const CODE_ATTEMPTS = 5;
/** How soon a refused sign-in may send another code. */
export const CODE_COOLDOWN_SEC = 30;

interface StoredCode {
  value: string;
  createdAt: Date;
  expiresAt: Date;
}

interface HookContext {
  path?: string;
  body?: unknown;
  context: {
    returned?: unknown;
    internalAdapter: {
      findUserByEmail(email: string): Promise<object | null>;
      findVerificationValue(identifier: string): Promise<StoredCode | null>;
    };
  };
}

function emailOf(body: unknown): string | null {
  const email = (body as { email?: unknown } | undefined)?.email;
  return typeof email === "string" && email ? email.toLowerCase() : null;
}

export async function codeBefore(ctx: HookContext): Promise<void> {
  // The emailed link is the other way to mark an address verified. Anyone could
  // ask for one to be sent for an account they registered on somebody else's
  // address, and one click would verify it. Sign-up uses the code, and the
  // change of email flow sends its links without this endpoint.
  if (ctx.path === "/send-verification-email") {
    throw new APIError("NOT_FOUND", { code: "NOT_FOUND", message: "Not found." });
  }
  const sending =
    ctx.path === "/email-otp/send-verification-otp" &&
    (ctx.body as { type?: unknown } | undefined)?.type === "email-verification";
  if (!sending && ctx.path !== "/sign-up/email") return;
  const email = emailOf(ctx.body);
  if (!email) return;

  if (sending) {
    // One code per address every 30 seconds, however many places ask. A new
    // code also resets the five tries, so this paces guessing too.
    const last = await ctx.context.internalAdapter.findVerificationValue(
      `email-verification-otp-${email}`,
    );
    if (last && isFresh(last)) {
      throw new APIError("TOO_MANY_REQUESTS", {
        code: "CODE_JUST_SENT",
        message: "A code was just sent.",
      });
    }
    return;
  }
  if (await ctx.context.internalAdapter.findUserByEmail(email)) {
    // With verification required, Better Auth answers a taken address with a
    // made-up success and would mail it a code. The sign-in screen already asks
    // whether an account exists, so say so and send nothing.
    throw new APIError("UNPROCESSABLE_ENTITY", {
      code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      message: "That email already has an account.",
    });
  }
}

/** A refused sign-in to an unverified account gets a fresh code. */
export async function codeAfter(
  ctx: HookContext,
  send: (email: string) => Promise<void>,
): Promise<void> {
  if (ctx.path !== "/sign-in/email") return;
  const { returned } = ctx.context;
  if (!(returned instanceof APIError) || returned.body?.code !== "EMAIL_NOT_VERIFIED") return;
  // Better Auth only answers that after the password matched.
  const email = emailOf(ctx.body);
  if (!email) return;

  const last = await ctx.context.internalAdapter.findVerificationValue(
    `email-verification-otp-${email}`,
  );
  if (last && isFresh(last)) return;
  await send(email);
}

/** A code sent moments ago that can still be used. */
export function isFresh(code: StoredCode, now = Date.now()): boolean {
  const attempts = Number(code.value.split(":").pop());
  return (
    attempts < CODE_ATTEMPTS &&
    code.expiresAt.getTime() > now &&
    now - code.createdAt.getTime() < CODE_COOLDOWN_SEC * 1000
  );
}

/**
 * The country typed at sign-up, saved with the account then, so it is there
 * however and whenever the address is verified later.
 */
export function signupCountry(ctx: {
  path?: string;
  body?: unknown;
  context: { returned?: unknown };
}): { userId: string; country: string } | null {
  if (ctx.path !== "/sign-up/email" || ctx.context.returned instanceof APIError) return null;
  const country = (ctx.body as { country?: unknown } | undefined)?.country;
  const userId = (ctx.context.returned as { user?: { id?: unknown } } | undefined)?.user?.id;
  if (typeof country !== "string" || !/^[A-Z]{2}$/.test(country) || typeof userId !== "string") {
    return null;
  }
  return { userId, country };
}
