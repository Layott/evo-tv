import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit";
import { generateId } from "@/lib/api/ids";
import { sendEmail } from "@/lib/email/send";
import { roleGrantedEmail, roleInvitationEmail } from "@/lib/email/messages";
import { log } from "@/lib/log";
import { hit } from "@/lib/playout/rate-limit";
import { SITE_URL } from "@/lib/site";
import { roleInfo, roleLabel } from "./role-catalog";
import { canGrantRole, roleRank, type PlatformRole } from "./roles";
import { idTokenEmail, mayApply, type Proof } from "./invite-proof";

/**
 * The one writer of role grants and role invitations.
 *
 * An admin granting a role to an address with no account leaves an invitation.
 * It is applied only to somebody who has proved the address is theirs, and
 * `mayApply` is the single place that decides what counts as proof. An account
 * that has not confirmed its address is treated the same way (`needsProof`).
 */

export const INVITE_DAYS = 14;
export const INVITE_COOKIE = "evotv_invite";
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const table = schema.roleInvitations;

export interface Actor {
  id: string;
  role: PlatformRole;
  name?: string | null;
}

export interface Invitation {
  id: string;
  email: string;
  role: PlatformRole;
  expiresAt: string;
}

const normalise = (email: string) => email.trim().toLowerCase();
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const sameHash = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const nowIso = () => new Date().toISOString();
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const open = () => and(isNull(table.acceptedAt), isNull(table.revokedAt));

/**
 * A raise for an account that never confirmed its address waits as an
 * invitation: anybody can register somebody else's address. Taking power away
 * never waits.
 */
export function needsProof(
  account: { emailVerified: boolean; role: string | null },
  target: PlatformRole,
) {
  return !account.emailVerified && roleRank(target) > roleRank(account.role ?? "user");
}

/** Invitation and role emails one admin may trigger (R59). */
export function hitRoleMail(adminId: string) {
  return hit(`role-mail:${adminId}`, 20, 10 * 60_000);
}

/**
 * Set an account's role on an admin's say. The explicit choice replaces any
 * invitation still waiting for that address. The caller audits the role change.
 */
export async function setUserRole(input: { userId: string; role: PlatformRole; actor: Actor }) {
  const [row] = await db
    .update(schema.user)
    .set({ role: input.role })
    .where(eq(schema.user.id, input.userId))
    .returning({ id: schema.user.id, role: schema.user.role, email: schema.user.email });
  if (row) await revokeOpenFor(row.email, input.actor);
  return row ?? null;
}

/** The role waiting for an address, so a route can refuse to touch one above the actor. */
export async function pendingInvitationRole(email: string): Promise<PlatformRole | null> {
  const [row] = await db
    .select({ role: table.role })
    .from(table)
    .where(and(eq(table.email, normalise(email)), open()))
    .limit(1);
  return (row?.role as PlatformRole | undefined) ?? null;
}

async function revokeOpenFor(email: string, actor: Actor) {
  // An invitation to a role the actor cannot grant is not theirs to withdraw.
  const pending = await pendingInvitationRole(email);
  if (!pending || !canGrantRole(actor.role, pending)) return;
  const revokedAt = nowIso();
  const gone = await db
    .update(table)
    .set({ revokedAt })
    .where(and(eq(table.email, normalise(email)), open()))
    .returning();
  for (const row of gone) {
    await writeAudit({
      actorId: actor.id,
      actorRole: actor.role,
      capability: "roster",
      action: "role_invitation.revoke",
      targetType: "role_invitation",
      targetId: row.id,
      before: { email: row.email, role: row.role, invitation: "open" },
      after: { email: row.email, role: row.role, invitation: "replaced" },
    });
  }
}

export type InvitationMade =
  | { ok: true; invitation: Invitation; emailed: boolean }
  | { ok: false; code: "ROLE_NOT_GRANTABLE" | "INVITE_CONFLICT" };

/**
 * Replace whatever is waiting for this address with a fresh invitation.
 *
 * Two admins (or one double click) can arrive together. Only one open row per
 * address can exist, so the loser of the insert answers with the winner's row
 * when it is for the same role, and otherwise replaces it. The winner sends the
 * one email.
 */
export async function createInvitation(input: {
  email: string;
  role: PlatformRole;
  actor: Actor;
}): Promise<InvitationMade> {
  const email = normalise(input.email);
  const token = randomBytes(32).toString("base64url");
  const row = {
    id: generateId("invite"),
    email,
    role: input.role,
    invitedBy: input.actor.id,
    tokenHash: hashToken(token),
    expiresAt: inDays(INVITE_DAYS),
  };
  let made = false;
  for (let attempt = 0; attempt < 3 && !made; attempt++) {
    await revokeOpenFor(email, input.actor);
    made = (await db.insert(table).values(row).onConflictDoNothing().returning({ id: table.id })).length > 0;
    if (made) break;
    const [other] = await db.select().from(table).where(and(eq(table.email, email), open())).limit(1);
    if (!other) continue;
    const role = other.role as PlatformRole;
    if (!canGrantRole(input.actor.role, role)) return { ok: false, code: "ROLE_NOT_GRANTABLE" };
    if (role === input.role) {
      const expiresAt = new Date(other.expiresAt).toISOString();
      return { ok: true, invitation: { id: other.id, email, role, expiresAt }, emailed: true };
    }
  }
  if (!made) return { ok: false, code: "INVITE_CONFLICT" };
  await writeAudit({
    actorId: input.actor.id,
    actorRole: input.actor.role,
    capability: "roster",
    action: "role_invitation.create",
    targetType: "role_invitation",
    targetId: row.id,
    before: null,
    after: { email, role: row.role, expiresAt: row.expiresAt },
  });
  const emailed = await mailInvitation(email, input.role, token, input.actor);
  return { ok: true, invitation: { id: row.id, email, role: input.role, expiresAt: row.expiresAt }, emailed };
}

export type InvitationChange =
  | { ok: true; invitation: Invitation; emailed: boolean }
  | { ok: false; code: "INVITE_NOT_FOUND" | "ROLE_NOT_GRANTABLE" };

async function openInvitation(id: string) {
  const [row] = await db.select().from(table).where(and(eq(table.id, id), open())).limit(1);
  return row ?? null;
}

/** A new link and a new fortnight. The old link stops working. */
export async function resendInvitation(id: string, actor: Actor): Promise<InvitationChange> {
  const row = await openInvitation(id);
  if (!row) return { ok: false, code: "INVITE_NOT_FOUND" };
  const role = row.role as PlatformRole;
  if (!canGrantRole(actor.role, role)) return { ok: false, code: "ROLE_NOT_GRANTABLE" };

  const token = randomBytes(32).toString("base64url");
  const expiresAt = inDays(INVITE_DAYS);
  // Whoever resends it is now the person standing behind it.
  await db
    .update(table)
    .set({ tokenHash: hashToken(token), expiresAt, invitedBy: actor.id })
    .where(eq(table.id, id));
  await writeAudit({
    actorId: actor.id,
    actorRole: actor.role,
    capability: "roster",
    action: "role_invitation.resend",
    targetType: "role_invitation",
    targetId: id,
    before: {
      email: row.email,
      invitedBy: row.invitedBy,
      expiresAt: new Date(row.expiresAt).toISOString(),
    },
    after: { email: row.email, invitedBy: actor.id, expiresAt },
  });
  const emailed = await mailInvitation(row.email, role, token, actor);
  return { ok: true, invitation: { id, email: row.email, role, expiresAt }, emailed };
}

export async function revokeInvitation(
  id: string,
  actor: Actor,
): Promise<{ ok: true } | { ok: false; code: "INVITE_NOT_FOUND" | "ROLE_NOT_GRANTABLE" }> {
  const row = await openInvitation(id);
  if (!row) return { ok: false, code: "INVITE_NOT_FOUND" };
  if (!canGrantRole(actor.role, row.role as PlatformRole)) {
    return { ok: false, code: "ROLE_NOT_GRANTABLE" };
  }
  await db.update(table).set({ revokedAt: nowIso() }).where(eq(table.id, id));
  await writeAudit({
    actorId: actor.id,
    actorRole: actor.role,
    capability: "roster",
    action: "role_invitation.revoke",
    targetType: "role_invitation",
    targetId: id,
    before: { email: row.email, role: row.role, invitation: "open" },
    after: { email: row.email, role: row.role, invitation: "revoked" },
  });
  return { ok: true };
}

/** Everything not yet accepted or revoked, expired ones included so they can be resent. */
export async function listOpenInvitations() {
  const rows = await db
    .select({
      id: table.id,
      email: table.email,
      role: table.role,
      expiresAt: table.expiresAt,
      inviterName: schema.user.name,
      inviterEmail: schema.user.email,
    })
    .from(table)
    .leftJoin(schema.user, eq(schema.user.id, table.invitedBy))
    .where(open())
    .orderBy(desc(table.createdAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role as PlatformRole,
    invitedBy: r.inviterName || r.inviterEmail || "A removed account",
    expiresAt: new Date(r.expiresAt).toISOString(),
    expired: new Date(r.expiresAt).getTime() <= Date.now(),
  }));
}

export type TokenState =
  | { ok: true; role: PlatformRole; email: string }
  | { ok: false; code: "INVITE_INVALID" | "INVITE_EXPIRED" | "INVITE_USED" };

export async function readInvitationToken(token: string): Promise<TokenState> {
  if (!INVITE_TOKEN_PATTERN.test(token)) return { ok: false, code: "INVITE_INVALID" };
  const [row] = await db.select().from(table).where(eq(table.tokenHash, hashToken(token))).limit(1);
  if (!row || row.revokedAt) return { ok: false, code: "INVITE_INVALID" };
  if (row.acceptedAt) return { ok: false, code: "INVITE_USED" };
  if (new Date(row.expiresAt).getTime() <= Date.now()) return { ok: false, code: "INVITE_EXPIRED" };
  return { ok: true, role: row.role as PlatformRole, email: row.email };
}

export type ApplyResult =
  | { applied: true; role: PlatformRole }
  | { applied: false; reason: "none" | "unproven" | "inviter_cannot_grant" };

/** Apply the invitation waiting for this account's address, if the proof holds. */
export async function applyInvitation(input: {
  userId: string;
  token?: string | null;
  proof: Proof;
}): Promise<ApplyResult> {
  const [account] = await db
    .select({
      email: schema.user.email,
      role: schema.user.role,
      emailVerified: schema.user.emailVerified,
      deletedAt: schema.user.deletedAt,
    })
    .from(schema.user)
    .where(eq(schema.user.id, input.userId))
    .limit(1);
  if (!account || account.deletedAt) return { applied: false, reason: "none" };

  const [invite] = await db
    .select()
    .from(table)
    .where(and(eq(table.email, normalise(account.email)), open(), gt(table.expiresAt, nowIso())))
    .limit(1);
  if (!invite) return { applied: false, reason: "none" };

  const logins = await db
    .select({ providerId: schema.account.providerId, idToken: schema.account.idToken })
    .from(schema.account)
    .where(eq(schema.account.userId, input.userId));
  const proven = mayApply({
    foreignSignIn: logins.some(
      (l) => l.providerId !== "credential" && idTokenEmail(l.idToken) !== invite.email,
    ),
    tokenMatches: Boolean(input.token) && sameHash(hashToken(input.token!), invite.tokenHash),
    emailVerified: account.emailVerified,
    hasPassword: logins.some((l) => l.providerId === "credential"),
    proof: input.proof,
  });
  if (!proven) return { applied: false, reason: "unproven" };

  // An invitation is only as good as the person behind it is today.
  const invited = invite.role as PlatformRole;
  const [inviter] = invite.invitedBy
    ? await db
        .select({ role: schema.user.role, deletedAt: schema.user.deletedAt })
        .from(schema.user)
        .where(eq(schema.user.id, invite.invitedBy))
        .limit(1)
    : [];
  if (!inviter || inviter.deletedAt || !canGrantRole(inviter.role, invited)) {
    log.warn("role.invite.inviter_cannot_grant", { invitationId: invite.id });
    return { applied: false, reason: "inviter_cannot_grant" };
  }

  const current = (account.role ?? "user") as PlatformRole;
  const next = roleRank(current) >= roleRank(invited) ? current : invited;

  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(table)
      .set({ acceptedAt: nowIso(), acceptedUserId: input.userId })
      .where(and(eq(table.id, invite.id), open()))
      .returning({ id: table.id });
    if (rows.length === 0) return false;
    if (next !== current) {
      await tx.update(schema.user).set({ role: next }).where(eq(schema.user.id, input.userId));
    }
    return true;
  });
  if (!claimed) return { applied: false, reason: "none" };

  await writeAudit({
    actorId: invite.invitedBy,
    actorRole: inviter.role,
    capability: "roster",
    action: "role_invitation.accept",
    targetType: "user",
    targetId: input.userId,
    before: { role: current, invitation: "open" },
    after: { role: next, invitation: "accepted" },
    meta: { invitationId: invite.id },
  });
  return { applied: true, role: next };
}

/** A mail that will not send never undoes the grant; the screen says so instead. */
async function mail(to: string, message: { subject: string; text: string; html: string }) {
  try {
    await sendEmail({ to, ...message });
    return true;
  } catch (err) {
    log.warn("role.mail.failed", { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

const describe = (role: PlatformRole, actor: Actor) => ({
  roleLabel: roleLabel(role),
  summary: roleInfo(role)?.recipient ?? "",
  grantedBy: actor.name?.trim() || "An EVO TV admin",
});

export function mailRoleGranted(to: string, role: PlatformRole, actor: Actor) {
  return mail(to, roleGrantedEmail({ ...describe(role, actor), url: `${SITE_URL}/login` }));
}

function mailInvitation(to: string, role: PlatformRole, token: string, actor: Actor) {
  return mail(
    to,
    roleInvitationEmail({
      ...describe(role, actor),
      // The token rides in the fragment, which a browser never sends to a
      // server, so it stays out of the access logs.
      url: `${SITE_URL}/signup?invite=1#${token}`,
      days: INVITE_DAYS,
    }),
  );
}
