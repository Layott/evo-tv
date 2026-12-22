import "server-only";
import { and, eq } from "drizzle-orm";
import { getOAuthState } from "better-auth/api";

import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit-write";
import { log } from "@/lib/log";

/**
 * What a social sign-in does to a password account that never proved its address.
 *
 * Sign-up does not require a verified address, so anyone can register with
 * somebody else's. When the owner of the inbox later signs in with Google or
 * Apple, Better Auth joins them to that account and leaves the password in
 * place, so whoever registered first could still get in.
 *
 * The provider has just proved who holds the inbox, so everything set up before
 * that proof goes: the password, every session and every push destination. The
 * address is marked verified, and the owner can set a password of their own
 * through forgot password. A verified account is left exactly as it was.
 */

/** The two endpoints where a provider sign-in joins an account on its own. */
const SIGN_IN_PATHS = new Set(["/callback/:id", "/sign-in/social"]);

export async function closeUnverifiedPassword(
  account: { userId: string; providerId: string },
  path: string | undefined,
): Promise<void> {
  if (account.providerId === "credential" || !path || !SIGN_IN_PATHS.has(path)) return;
  // Somebody already signed in who asked to connect a provider comes back
  // through the same callback. That is their own choice, not a new claim.
  if ((await getOAuthState())?.link) return;

  const { userId } = account;
  const [user] = await db
    .select({ emailVerified: schema.user.emailVerified })
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  if (!user || user.emailVerified) return;

  const password = and(eq(schema.account.userId, userId), eq(schema.account.providerId, "credential"));
  const [credential] = await db.select({ id: schema.account.id }).from(schema.account).where(password);
  if (!credential) return;

  // One transaction: a half-done clean-up must fail the sign-in, not pass it.
  await db.transaction(async (tx) => {
    await tx.delete(schema.account).where(password);
    await tx.delete(schema.session).where(eq(schema.session.userId, userId));
    await tx.delete(schema.expoPushTokens).where(eq(schema.expoPushTokens.userId, userId));
    await tx.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, userId));
    await tx.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, userId));
  });

  log.warn("auth.unverified_password_removed", { userId, provider: account.providerId });
  await writeAudit({
    actorId: null,
    action: "auth.unverified_password_removed",
    targetType: "user",
    targetId: userId,
    before: { emailVerified: false, passwordSignIn: true },
    after: { emailVerified: true, passwordSignIn: false },
    meta: { provider: account.providerId },
  });
}
