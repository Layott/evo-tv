import "server-only";
import crypto from "node:crypto";
import { and, eq, isNull, or, gt, desc } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit";

export type SanctionKind = "suspended" | "banned" | "chat_banned";

export const SANCTION_KINDS = ["suspended", "banned", "chat_banned"] as const;

/**
 * Active sanctions for a user: not reverted AND (no expiry OR expiry in future).
 * Returns the rows; callers decide whether to block based on `kind`.
 */
export async function activeSanctions(userId: string) {
  const nowIso = new Date().toISOString();
  return db
    .select()
    .from(schema.userSanctions)
    .where(
      and(
        eq(schema.userSanctions.userId, userId),
        isNull(schema.userSanctions.revertedAt),
        or(
          isNull(schema.userSanctions.expiresAt),
          gt(schema.userSanctions.expiresAt, nowIso),
        ),
      ),
    )
    .orderBy(desc(schema.userSanctions.createdAt));
}

export async function hasActiveSanction(
  userId: string,
  kind: SanctionKind,
): Promise<boolean> {
  const rows = await activeSanctions(userId);
  return rows.some((r) => r.kind === kind);
}

export async function isAccountBlocked(userId: string): Promise<boolean> {
  const rows = await activeSanctions(userId);
  return rows.some((r) => r.kind === "suspended" || r.kind === "banned");
}

export async function isChatBlocked(userId: string): Promise<boolean> {
  const rows = await activeSanctions(userId);
  return rows.some(
    (r) =>
      r.kind === "chat_banned" || r.kind === "suspended" || r.kind === "banned",
  );
}

export type SanctionRefusal = "self" | "not_found" | "outranked" | "already_active";

export type IssuedSanction =
  | { ok: true; sanctionId: string; expiresAt: string | null; sessionsRevoked: number }
  | { ok: false; refusal: SanctionRefusal; targetRole?: string };

/** Who nobody may act against: themselves, and an account of their own rank or higher at the top. */
export function rankRefusal(
  actor: { id: string; role: string },
  targetUserId: string,
  targetRole: string,
): "self" | "outranked" | null {
  if (actor.id === targetUserId) return "self";
  if (targetRole === "head_admin" || (targetRole === "admin" && actor.role !== "head_admin")) return "outranked";
  return null;
}

/**
 * Sanction an account: the only way one is issued by a person. A suspension or ban also ends every sign-in. The
 * caller has already checked that the actor's rank allows this kind.
 */
export async function issueSanction(input: {
  actor: { id: string; role: string };
  targetUserId: string;
  kind: SanctionKind;
  reason: string;
  expiresInSec?: number;
}): Promise<IssuedSanction> {
  const { actor, targetUserId, kind, reason, expiresInSec } = input;
  if (actor.id === targetUserId) return { ok: false, refusal: "self" };

  const target = (await db.select().from(schema.user).where(eq(schema.user.id, targetUserId)).limit(1))[0];
  if (!target) return { ok: false, refusal: "not_found" };

  // Prevent lower-rank admin from sanctioning equal-or-higher-rank.
  const targetRole = (target as { role?: string }).role ?? "user";
  if (rankRefusal(actor, targetUserId, targetRole)) {
    return { ok: false, refusal: "outranked", targetRole };
  }
  if ((await activeSanctions(targetUserId)).some((s) => s.kind === kind)) {
    return { ok: false, refusal: "already_active" };
  }

  const nowMs = Date.now();
  const id = "san_" + crypto.randomBytes(8).toString("hex");
  const expiresAt = expiresInSec ? new Date(nowMs + expiresInSec * 1000).toISOString() : null;
  await db.insert(schema.userSanctions).values({
    id,
    userId: targetUserId,
    kind,
    reason,
    issuedBy: actor.id,
    expiresAt,
    revertedAt: null,
    revertedBy: null,
    createdAt: new Date(nowMs).toISOString(),
  });

  // Hard-kick: suspended/banned wipes all active sessions.
  let sessionsRevoked = 0;
  if (kind === "suspended" || kind === "banned") {
    const result = await db
      .delete(schema.session)
      .where(eq(schema.session.userId, targetUserId))
      .returning({ id: schema.session.id });
    sessionsRevoked = result.length;
  }

  await writeAudit({
    actorId: actor.id,
    action: `user.sanction.${kind}`,
    before: null,
    after: { kind, reason, expiresAt, sessionsRevoked },
    targetType: "user",
    targetId: targetUserId,
    meta: { role: actor.role, reason, expiresAt, sessionsRevoked, sanctionId: id },
  });
  return { ok: true, sanctionId: id, expiresAt, sessionsRevoked };
}
