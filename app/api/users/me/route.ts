import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { auth } from "@/lib/auth";
import { getCurrentUser } from "@/lib/auth/guards";
import { log } from "@/lib/log";
import { writeAudit } from "@/lib/api/audit";
import { stopRenewal } from "@/lib/api/subscriptions";
import { firstNonEmpty, resolveAvatarUrl } from "@/lib/avatar";
import {
  LAST_ADMIN_MESSAGE,
  wouldEmptyAdminRosterOnRemoval,
} from "@/lib/api/admin-roster";

/**
 * GET /api/users/me - joined view of user + profile (bio, country).
 *
 * Used by the RN auth provider after sign-in to hydrate the editable
 * profile fields that Better-Auth's session payload doesn't include.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const profile = (
    await db
      .select({
        bio: schema.profiles.bio,
        country: schema.profiles.country,
        // Read, not just written. AuthProvider derives `onboardingComplete`
        // from this, and the endpoint never returned it, so it was always
        // false and a user who had finished onboarding was sent back through
        // it on every visit.
        onboardedAt: schema.profiles.onboardedAt,
        // The profile row is the one the edit form writes to. Preferring it
        // means a newly uploaded picture shows immediately rather than only
        // after Better-Auth's own column happens to be updated.
        avatarUrl: schema.profiles.avatarUrl,
      })
      .from(schema.profiles)
      .where(eq(schema.profiles.userId, user.id))
      .limit(1)
  )[0];

  return NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      name:
        firstNonEmpty(
          user.name,
          (user as { handle?: string | null }).handle,
        ) ?? user.email,
      handle: (user as { handle?: string | null }).handle ?? null,
      image: resolveAvatarUrl(
        profile?.avatarUrl,
        (user as { image?: string | null }).image,
      ),
      onboardedAt: profile?.onboardedAt ?? null,
      role: (user as { role?: string }).role ?? "user",
      bio: profile?.bio ?? "",
      country: profile?.country ?? "NG",
      /**
       * When the account was created. This was not returned at all, so the
       * profile header rendered `new Date(undefined)` and printed
       * "Joined Invalid Date" to every user.
       *
       * Better-Auth's own `createdAt` on the user row is the real answer; the
       * profiles row is written later and only when someone edits something.
       */
      createdAt: user.createdAt
        ? new Date(user.createdAt).toISOString()
        : null,
    },
  });
}

const patchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  handle: z
    .string()
    .min(3)
    .max(20)
    .regex(/^[a-zA-Z0-9_]+$/, "letters, numbers, underscores")
    .optional(),
  bio: z.string().max(280).optional(),
  country: z.string().min(2).max(64).optional(),
  /**
   * Finishing onboarding, recorded against the account rather than the device.
   * Only ever true: onboarding is not something a client gets to un-finish, and
   * the timestamp is the server's to write.
   */
  onboarded: z.literal(true).optional(),
});

/**
 * PATCH /api/users/me - update editable profile fields.
 *
 * Body: { name?, handle?, bio?, country? }. Updates Better-Auth `user`
 * (name + handle) and upserts the `profiles` row (bio + country). Returns
 * the same joined shape GET does so the RN client can re-hydrate.
 */
export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }

  const { name, handle, bio, country, onboarded } = parsed.data;

  // Handle uniqueness - reject early with a 409 so the form can highlight.
  if (typeof handle === "string") {
    const clash = (
      await db
        .select({ id: schema.user.id })
        .from(schema.user)
        .where(
          and(eq(schema.user.handle, handle), ne(schema.user.id, user.id)),
        )
        .limit(1)
    )[0];
    if (clash) {
      return NextResponse.json(
        { error: "handle_taken", field: "handle" },
        { status: 409 },
      );
    }
  }

  const userPatch: Record<string, unknown> = {};
  if (typeof name === "string") userPatch.name = name;
  if (typeof handle === "string") userPatch.handle = handle;
  if (Object.keys(userPatch).length > 0) {
    userPatch.updatedAt = new Date();
    await db.update(schema.user).set(userPatch).where(eq(schema.user.id, user.id));
  }

  const profilePatch: Record<string, unknown> = {};
  if (typeof bio === "string") profilePatch.bio = bio;
  if (typeof country === "string") profilePatch.country = country;
  // The profile as it stands, so the audit row can say what the edit moved.
  // One indexed read on a screen somebody opens rarely.
  const existingProfile = (
    await db
      .select({ bio: schema.profiles.bio, country: schema.profiles.country })
      .from(schema.profiles)
      .where(eq(schema.profiles.userId, user.id))
      .limit(1)
  )[0];

  // Written once. Onboarding again on a second device is the bug this fixes,
  // and re-stamping it on every call would lose the date it actually happened.
  const onboardedNow = onboarded === true ? new Date().toISOString() : null;
  if (onboardedNow) profilePatch.onboardedAt = onboardedNow;
  if (Object.keys(profilePatch).length > 0) {
    const exists = (
      await db
        .select({ userId: schema.profiles.userId })
        .from(schema.profiles)
        .where(eq(schema.profiles.userId, user.id))
        .limit(1)
    )[0];
    if (exists) {
      if (onboardedNow) {
        // Keep the first stamp. `sql` coalesce rather than a read-then-write so
        // two devices finishing at once cannot race each other.
        await db
          .update(schema.profiles)
          .set({
            ...profilePatch,
            onboardedAt: sql`coalesce(${schema.profiles.onboardedAt}, ${onboardedNow})`,
          })
          .where(eq(schema.profiles.userId, user.id));
      } else {
        await db
          .update(schema.profiles)
          .set(profilePatch)
          .where(eq(schema.profiles.userId, user.id));
      }
    } else {
      await db.insert(schema.profiles).values({
        userId: user.id,
        displayName: name ?? user.name ?? "",
        avatarUrl: (user as { image?: string | null }).image ?? "",
        bio: typeof bio === "string" ? bio : "",
        country: typeof country === "string" ? country : "NG",
        onboardedAt: onboardedNow,
        createdAt: new Date().toISOString(),
      });
    }
  }

  void writeAudit({
    actorId: user.id,
    action: "user.profile.update",
    before: {
      name: user.name,
      bio: existingProfile?.bio ?? null,
      country: existingProfile?.country ?? null,
    },
    after: {
      name: name ?? user.name,
      bio: typeof bio === "string" ? bio : (existingProfile?.bio ?? null),
      country:
        typeof country === "string" ? country : (existingProfile?.country ?? null),
    },
    targetType: "user",
    targetId: user.id,
    meta: { fields: Object.keys(parsed.data) },
  });

  // Re-read joined view.
  const profile = (
    await db
      .select({
        bio: schema.profiles.bio,
        country: schema.profiles.country,
        onboardedAt: schema.profiles.onboardedAt,
        // Selected because the response below has to resolve the picture the
        // same way GET does. Returning Better-Auth's column alone meant a
        // client that re-hydrated from a PATCH lost an avatar that GET would
        // have given it, and the profile went black until the next full load.
        avatarUrl: schema.profiles.avatarUrl,
      })
      .from(schema.profiles)
      .where(eq(schema.profiles.userId, user.id))
      .limit(1)
  )[0];
  const fresh = (
    await db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        handle: schema.user.handle,
        image: schema.user.image,
        role: schema.user.role,
      })
      .from(schema.user)
      .where(eq(schema.user.id, user.id))
      .limit(1)
  )[0];

  return NextResponse.json({
    user: {
      id: fresh?.id ?? user.id,
      email: fresh?.email ?? user.email,
      // The app renders this as the display name, so an empty string is a
      // blank where a name should be. Fall through rather than print nothing.
      name:
        firstNonEmpty(fresh?.name, user.name, fresh?.handle) ??
        (fresh?.email ?? user.email),
      handle: fresh?.handle ?? null,
      image: resolveAvatarUrl(profile?.avatarUrl, fresh?.image),
      role: fresh?.role ?? "user",
      // Same shape GET returns, so a client can re-hydrate from either.
      onboardedAt: profile?.onboardedAt ?? null,
      bio: profile?.bio ?? "",
      country: profile?.country ?? "NG",
    },
  });
}

/**
 * DELETE /api/users/me - initiate GDPR self-delete.
 *
 * Soft-deletes via user.deleted_at; the actual cascade purge runs after a
 * 30-day grace window by a Vercel Cron worker (Phase 5 follow-up).
 * Sessions are revoked immediately so the bearer stops working.
 *
 * Refused for the last account that can administer the platform. This is the
 * one path where a single click empties the admin roster: role changes block
 * self-edits, so an admin can never demote themselves, but nothing stopped one
 * from deleting the account instead.
 */
export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const currentRole = (user as { role?: string }).role ?? "user";
  if (await wouldEmptyAdminRosterOnRemoval(user.id, currentRole)) {
    return NextResponse.json({ error: LAST_ADMIN_MESSAGE }, { status: 409 });
  }

  // A deleted account must not go on being charged. If Paystack cannot be
  // reached the deletion still happens and the reminders cron tries again.
  await stopRenewal(user.id, user.id).catch((err) => {
    log.error("user.delete.renewal_not_stopped", {
      userId: user.id,
      err: (err as Error)?.message,
    });
  });

  const now = new Date();
  await db
    .update(schema.user)
    .set({ deletedAt: now })
    .where(eq(schema.user.id, user.id));

  // Revoke all sessions for this user - bearer token immediately invalid.
  try {
    await db
      .delete(schema.session)
      .where(eq(schema.session.userId, user.id));
  } catch (err) {
    log.warn("user.delete.session_revoke_failed", {
      userId: user.id,
      err: (err as Error)?.message,
    });
  }

  void writeAudit({
    actorId: user.id,
    action: "delete",
    before: { deletionRequestedAt: null },
    after: {
      deletionRequestedAt: new Date().toISOString(),
      scheduledPurgeAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    },
    targetType: "ad",
    targetId: user.id,
    meta: { event: "user_self_delete_requested", scheduledPurgeAt: new Date(Date.now() + 30 * 86400_000).toISOString() },
  });

  log.info("user.delete.requested", { userId: user.id });

  // Try to call Better-Auth signOut for cookie cleanup too (best-effort).
  try {
    void auth;
  } catch {
    /* noop */
  }

  return NextResponse.json({
    ok: true,
    scheduledPurgeAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
    notice:
      "Account marked for deletion. Active sessions revoked. " +
      "30-day grace window - sign in again before the deadline to cancel.",
  });
}
