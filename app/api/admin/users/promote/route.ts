import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { invitationError } from "@/lib/api/role-invitation-errors";
import {
  createInvitation,
  hitRoleMail,
  mailRoleGranted,
  needsProof,
  pendingInvitationRole,
  setUserRole,
} from "@/lib/auth/role-grants";
import { requireMinRole } from "@/lib/auth/guards";
import { PLATFORM_ROLES } from "@/lib/auth/role-catalog";
import { writeAudit } from "@/lib/api/audit";
import { canGrantRole, type PlatformRole } from "@/lib/auth/roles";
import { LAST_ADMIN_MESSAGE, wouldEmptyAdminRoster } from "@/lib/api/admin-roster";

/**
 * Grant a role to someone by email.
 *
 * PATCH /api/admin/users takes a user id, which the roster screen only has for
 * accounts already on the page. Adding an admin usually starts from an email
 * address someone was given, and paging through the whole user list to find it
 * is not a workflow.
 *
 * With an account whose address is confirmed, the role is set and they are told
 * by email. Without one, or when a raise is for an address nobody has confirmed,
 * they are sent an invitation, applied once they prove the address is theirs
 * (lib/auth/role-grants.ts). No account is created here.
 */

/** Guest is the signed-out sentinel: granting it locks an account out. */
const GRANTABLE = PLATFORM_ROLES.filter((r) => r !== "guest") as typeof PLATFORM_ROLES;

const bodySchema = z.object({
  email: z.string().trim().email().max(320),
  role: z.enum(GRANTABLE),
});

export async function POST(req: NextRequest) {
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  const { email, role: targetRole } = parsed.data;

  if (!canGrantRole(guard.role, targetRole)) {
    return NextResponse.json(
      { error: `Role ${guard.role} cannot grant ${targetRole}` },
      { status: 403 },
    );
  }

  // A grant replaces a waiting invitation, so it may not outrank the actor.
  const pending = await pendingInvitationRole(email);
  if (pending && !canGrantRole(guard.role, pending)) return invitationError("ROLE_NOT_GRANTABLE");

  const actor = { id: guard.user.id, role: guard.role, name: guard.user.name };

  // Addresses are stored as typed, so a lookup on the raw string misses
  // `Ada@evotv.co` for an account signed up as `ada@evotv.co`. Someone reading
  // an email address off a phone screen types whichever they see.
  const target = (
    await db
      .select({
        id: schema.user.id,
        email: schema.user.email,
        role: schema.user.role,
        emailVerified: schema.user.emailVerified,
        deletedAt: schema.user.deletedAt,
      })
      .from(schema.user)
      .where(sql`lower(${schema.user.email}) = ${email.toLowerCase()}`)
      .limit(1)
  )[0];

  const invite = async (needsConfirmation: boolean) => {
    const limit = hitRoleMail(actor.id);
    if (!limit.ok) return tooMany(limit.retryAfterSec);
    const made = await createInvitation({ email, role: targetRole, actor });
    if (!made.ok) return invitationError(made.code);
    const { invitation, emailed } = made;
    return NextResponse.json({
      ok: true,
      outcome: "invited",
      email: invitation.email,
      role: targetRole,
      invitation: { id: invitation.id, expiresAt: invitation.expiresAt },
      emailed,
      needsConfirmation,
    });
  };

  if (!target) return invite(false);
  if (target.deletedAt) {
    return NextResponse.json(
      { error: `The account for ${email} is deleted and cannot hold a role.` },
      { status: 409 },
    );
  }
  if (target.id === guard.user.id) {
    return NextResponse.json(
      { error: "You cannot change your own role" },
      { status: 400 },
    );
  }

  const currentRole = (target.role ?? "user") as PlatformRole;
  if (!canGrantRole(guard.role, currentRole)) {
    return NextResponse.json(
      { error: `Cannot modify a ${currentRole} (you are ${guard.role})` },
      { status: 403 },
    );
  }
  if (currentRole === targetRole) {
    // Still writes: it clears an invitation left waiting for this address.
    await setUserRole({ userId: target.id, role: targetRole, actor });
    return NextResponse.json({
      ok: true,
      outcome: "granted",
      id: target.id,
      email: target.email,
      role: targetRole,
      unchanged: true,
      emailed: false,
    });
  }
  if (await wouldEmptyAdminRoster(target.id, currentRole, targetRole)) {
    return NextResponse.json({ error: LAST_ADMIN_MESSAGE }, { status: 409 });
  }
  if (needsProof(target, targetRole)) return invite(true);

  const limit = hitRoleMail(actor.id);
  if (!limit.ok) return tooMany(limit.retryAfterSec);
  await setUserRole({ userId: target.id, role: targetRole, actor });

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "roster",
    action: "role.grant",
    targetType: "user",
    targetId: target.id,
    before: { role: currentRole },
    after: { role: targetRole },
    meta: { byEmail: true },
  });

  const emailed = await mailRoleGranted(target.email, targetRole, actor);

  return NextResponse.json({
    ok: true,
    outcome: "granted",
    id: target.id,
    email: target.email,
    role: targetRole,
    emailed,
  });
}

function tooMany(retryAfterSec: number) {
  const message = "Too many role emails at once. Try again in a few minutes.";
  return NextResponse.json(
    { status: "error", code: "RATE_LIMITED", message, error: message },
    { status: 429, headers: { "retry-after": String(retryAfterSec) } },
  );
}
