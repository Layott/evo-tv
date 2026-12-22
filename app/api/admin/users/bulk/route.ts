import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";
import { PLATFORM_ROLES } from "@/lib/auth/role-catalog";
import { writeAudit } from "@/lib/api/audit";
import { canGrantRole, type PlatformRole } from "@/lib/auth/roles";
import { createInvitation, hitRoleMail, needsProof, setUserRole } from "@/lib/auth/role-grants";
import { wouldEmptyAdminRoster } from "@/lib/api/admin-roster";

const bulkSchema = z.object({
  userIds: z.array(z.string()).min(1).max(100),
  role: z.enum(PLATFORM_ROLES),
});

/**
 * POST /api/admin/users/bulk
 *
 * Set the same role on a batch of users. Self-edit + canGrantRole checks
 * apply per-row; rejected rows are reported back. One audit row per
 * actually-updated user.
 */
export async function POST(req: NextRequest) {
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;

  const parsed = bulkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  const { userIds, role: targetRole } = parsed.data;

  if (!canGrantRole(guard.role, targetRole)) {
    return NextResponse.json(
      { error: `Role ${guard.role} cannot grant ${targetRole}` },
      { status: 403 },
    );
  }

  const rows = await db
    .select({
      id: schema.user.id,
      role: schema.user.role,
      email: schema.user.email,
      emailVerified: schema.user.emailVerified,
    })
    .from(schema.user)
    .where(inArray(schema.user.id, userIds));

  const updated: string[] = [];
  const invited: string[] = [];
  const skipped: { id: string; reason: string }[] = [];

  for (const row of rows) {
    if (row.id === guard.user.id) {
      skipped.push({ id: row.id, reason: "self" });
      continue;
    }
    const currentRole = (row.role ?? "user") as PlatformRole;
    if (!canGrantRole(guard.role, currentRole)) {
      skipped.push({ id: row.id, reason: `cannot modify ${currentRole}` });
      continue;
    }
    if (currentRole === targetRole) {
      skipped.push({ id: row.id, reason: "noop" });
      continue;
    }
    // Checked inside the loop, not before it: each update lands immediately, so
    // a batch that demotes two of the three remaining admins has to be stopped
    // on the row that empties the roster, not on the whole request.
    if (await wouldEmptyAdminRoster(row.id, currentRole, targetRole)) {
      skipped.push({ id: row.id, reason: "last_admin" });
      continue;
    }
    if (needsProof(row, targetRole)) {
      if (!hitRoleMail(guard.user.id).ok) {
        skipped.push({ id: row.id, reason: "rate_limited" });
        continue;
      }
      const made = await createInvitation({
        email: row.email,
        role: targetRole,
        actor: { id: guard.user.id, role: guard.role, name: guard.user.name },
      });
      if (made.ok) invited.push(row.id);
      else skipped.push({ id: row.id, reason: made.code });
      continue;
    }
    await setUserRole({
      userId: row.id,
      role: targetRole,
      actor: { id: guard.user.id, role: guard.role },
    });
    await writeAudit({
      actorId: guard.user.id,
      actorRole: guard.role,
      capability: "roster",
      action: "role.grant",
      targetType: "user",
      targetId: row.id,
      before: { role: currentRole },
      after: { role: targetRole },
      meta: { bulk: true },
    });
    updated.push(row.id);
  }

  return NextResponse.json({
    ok: true,
    updatedCount: updated.length,
    invitedCount: invited.length,
    skippedCount: skipped.length + (userIds.length - rows.length),
    skipped: [
      ...skipped,
      ...userIds
        .filter((id) => !rows.find((r) => r.id === id))
        .map((id) => ({ id, reason: "not_found" })),
    ],
  });
}
