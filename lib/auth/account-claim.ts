import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { getOAuthState } from "better-auth/api";

import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit-write";
import { log } from "@/lib/log";

/**
 * What an inbox proof does to a password account that never proved its address.
 *
 * Sign-up does not require a verified address, so anyone can register with
 * somebody else's. When the owner of the inbox later signs in with Google,
 * Apple or an emailed code, Better Auth joins them to that account and leaves
 * the password in place, so whoever registered first could still get in.
 *
 * The inbox has just been proved, so everything set up before that proof goes:
 * the password, every session, every push destination and every change of
 * address still waiting in somebody's mail. The address is marked verified, and
 * the owner can set a password of their own through forgot password. A verified
 * account is left exactly as it was.
 */

/** The two endpoints where a provider sign-in joins an account on its own. */
const SOCIAL_SIGN_IN_PATHS = new Set(["/callback/:id", "/sign-in/social"]);

/** Longer than any verification link lives, which is an hour. */
const CLAIM_MEMORY_MS = 24 * 60 * 60 * 1000;

const claimKey = (userId: string) => `account-claimed:${userId}`;

type Proof = "google" | "apple" | "email-code" | "password-reset" | (string & {});

async function claimUnverifiedAccount(userId: string, via: Proof): Promise<void> {
  const [user] = await db
    .select({ emailVerified: schema.user.emailVerified })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  if (!user || user.emailVerified) return;

  const password = and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential"));
  const [credential] = await db.select({ id: schema.account.id }).from(schema.account).where(password);
  // On a code sign-in Better Auth (1.7) has already removed the password and
  // the sessions by now. Push destinations, mailed links and the record of it
  // are still ours to do, so a missing password is no reason to stop there.
  if (!credential && via !== "email-code") return;

  // A reset has just written the owner's own password over the old one.
  const keepPassword = via === "password-reset";

  // One transaction: a half-done clean-up must fail the sign-in, not pass it.
  const ended = await db.transaction(async (tx) => {
    if (!keepPassword) await tx.delete(schema.account).where(password);
    const sessions = await tx
      .delete(schema.session)
      .where(eq(schema.session.userId, userId))
      .returning({ id: schema.session.id });
    await tx.delete(schema.expoPushTokens).where(eq(schema.expoPushTokens.userId, userId));
    await tx.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
    await tx.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, userId));
    // Read by `isFromBeforeClaim`: links mailed before this moment are dead.
    await tx.insert(schema.verification).values({
      id: crypto.randomUUID(),
      identifier: claimKey(userId),
      value: String(Date.now()),
      expiresAt: new Date(Date.now() + CLAIM_MEMORY_MS),
    });
    return sessions.length;
  });

  log.warn("auth.unverified_account_claimed", { userId, via });
  await writeAudit({
    actorId: null,
    action: "auth.unverified_account_claimed",
    targetType: "user",
    targetId: userId,
    // Not "password..." anything: the audit writer blanks such keys.
    before: { emailVerified: false, emailLogin: true, sessions: ended },
    after: { emailVerified: true, emailLogin: keepPassword, sessions: 0 },
    meta: { via },
  });
}

/** Google or Apple joining an account: the redirect flow and the id token flow. */
export async function claimOnSocialLink(
  account: { userId: string; providerId: string },
  path: string | undefined,
): Promise<void> {
  if (account.providerId === "credential" || !path || !SOCIAL_SIGN_IN_PATHS.has(path)) return;
  // Somebody already signed in who asked to connect a provider comes back
  // through the same callback. That is their own choice, not a new claim.
  if ((await getOAuthState())?.link) return;
  await claimUnverifiedAccount(account.userId, account.providerId);
}

/**
 * Signing in with an emailed code. Better Auth marks the address verified after
 * it has accepted the code and before it makes the session, and that update is
 * where this runs. `/email-otp/verify-email` is left alone on purpose: it is how
 * somebody who just registered with a password verifies it.
 */
export async function claimOnEmailCode(
  change: { emailVerified?: boolean },
  context: { path?: string; body?: unknown } | null | undefined,
): Promise<void> {
  if (!change.emailVerified || context?.path !== "/sign-in/email-otp") return;
  const email = (context.body as { email?: string } | undefined)?.email?.toLowerCase();
  if (!email) return;
  const [user] = await db.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email));
  if (user) await claimUnverifiedAccount(user.id, "email-code");
}

/** A password reset by code. The new password stays, everything older goes. */
export async function claimOnPasswordReset(userId: string): Promise<void> {
  await claimUnverifiedAccount(userId, "password-reset");
}

/**
 * Whether a change-of-address link was mailed before its account was claimed.
 *
 * Whoever registered first can ask to move the account to an address of their
 * own and hold on to the link. Following it needs no session and signs the
 * follower in, so without this it takes the account back after the claim.
 *
 * The token is only decoded, not verified: this can do nothing but refuse, and
 * the endpoint checks the signature afterwards.
 */
export async function isFromBeforeClaim(token: string): Promise<boolean> {
  let claims: { email?: unknown; updateTo?: unknown; iat?: unknown };
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    return false;
  }
  if (!claims?.updateTo || typeof claims.email !== "string" || typeof claims.iat !== "number") return false;

  const [user] = await db
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(eq(schema.user.email, claims.email.toLowerCase()));
  if (!user) return false;

  const [claim] = await db
    .select({ id: schema.verification.id })
    .from(schema.verification)
    .where(
      and(
        eq(schema.verification.identifier, claimKey(user.id)),
        gte(sql`${schema.verification.value}::bigint`, claims.iat * 1000),
      ),
    )
    .limit(1);
  return Boolean(claim);
}

/**
 * The cached session cookie answers for five minutes without reading the
 * database, so a revoked session would outlive the claim by that long. A cookie
 * for an unverified account never matches its version, so those sessions are
 * always read from the database and end the moment they are deleted.
 */
export function sessionCacheVersion(_session: unknown, user: { emailVerified?: boolean }): string {
  return user.emailVerified ? "1" : crypto.randomUUID();
}
