import "server-only";
import { NextResponse } from "next/server";
import { db, schema } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/guards";
import { hasMinRole } from "@/lib/auth/roles";
import { eq } from "drizzle-orm";
import { hasCapability, type Capability } from "@/lib/auth/capabilities";
import type { SessionUser } from "@/lib/auth";
import { writeAudit } from "@/lib/api/audit-write";

export type AdminGuardOk = {
  ok: true;
  user: SessionUser;
  /**
   * The role as the database holds it, not as the session remembers it.
   *
   * Every audit row records this, so the log says which hat somebody was
   * wearing when they acted rather than only who they were.
   */
  role: string;
};
export type AdminGuardFail = { ok: false; response: NextResponse };
export type AdminGuardResult = AdminGuardOk | AdminGuardFail;

/**
 * Ensure the current request is from a logged-in admin. On failure, returns a
 * 403 NextResponse wrapped in the result so the caller can return it directly.
 *
 * Compares on the ladder, not with `role !== "admin"`. That equality check was
 * false for a **head_admin**, so the highest role on the platform was refused
 * by every write route that uses this guard: creating a show, uploading a file,
 * editing the catalogue, publishing a VOD. The role could hand out roles and
 * could not publish anything.
 */
export async function requireAdminFromRequest(): Promise<AdminGuardResult> {
  const user = await getCurrentUser();
  // The live role, not the one stamped into the session when they signed in.
  const role = user ? await currentRole(user.id) : null;
  if (!user || !hasMinRole(role, "admin")) {
    return {
      ok: false,
      response: new NextResponse("Admin required", { status: 403 }),
    };
  }
  return { ok: true, user, role: role ?? "user" };
}

/**
 * The role this account holds right now, read from the database.
 *
 * Better-Auth stamps the role into the session, so promoting somebody changed
 * nothing until they signed out and back in: the owner's own account showed
 * `user` on a screen it had just been made admin of. A room check that reads a
 * stale copy is worse than no check, because it is wrong in both directions,
 * so this asks the row.
 *
 * One indexed primary-key lookup per guarded request. API-key callers carry no
 * session at all and are answered the same way.
 */
export async function currentRole(userId: string): Promise<string | null> {
  const row = (
    await db
      .select({ role: schema.user.role, deletedAt: schema.user.deletedAt })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1)
  )[0];
  // A deleted account keeps its row until the purge runs. It holds nothing.
  if (!row || row.deletedAt) return null;
  return row.role;
}

/**
 * Ensure the caller may open a given room.
 *
 * Rooms are `capabilities.ts`; rank is not consulted. An admin holds every
 * room, so converting a route from `requireAdminFromRequest` to this never
 * takes access away from anybody who had it.
 */
export async function requireCapability(
  capability: Capability,
): Promise<AdminGuardResult> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      response: new NextResponse("Sign in required", { status: 401 }),
    };
  }
  const role = await currentRole(user.id);
  if (!hasCapability(role, capability)) {
    return {
      ok: false,
      response: new NextResponse(`${capability} access required`, {
        status: 403,
      }),
    };
  }
  return {
    ok: true,
    user: { ...user, role } as SessionUser,
    role: role ?? "user",
  };
}

export { generateId } from "@/lib/api/ids";

/**
 * What was acted on. A free string rather than a union, because the log has to
 * be able to record a kind of record nobody thought of when this was written,
 * and a union that lags reality means those actions go unlogged.
 */
export type AuditTargetType = string;
export type AuditAction = string;

export { diffFields } from "@/lib/api/audit-diff";

/**
 * The single audit writer lives in `lib/api/audit-write.ts`; this is the same
 * function, so every import path records the same complete row.
 */
export { writeAudit } from "@/lib/api/audit-write";

/**
 * The same thing, with the actor and the room filled in from the guard.
 *
 * Every room route already holds its guard result, so this is the shape almost
 * every call site wants and the one that cannot forget to record the role.
 */
export async function auditFromGuard(
  guard: AdminGuardOk,
  capability: Capability,
  params: {
    action: AuditAction;
    targetType: AuditTargetType;
    targetId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    meta?: Record<string, unknown> | null;
  },
): Promise<void> {
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability,
    ...params,
  });
}

/**
 * Detect a SQLite UNIQUE-constraint collision and map it to a 409 response.
 * Returns `null` for other errors so the caller can re-raise / 500.
 */
export function mapSqliteUniqueError(err: unknown): NextResponse | null {
  const message =
    typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err);
  if (/UNIQUE constraint failed/i.test(message) || /duplicate key value violates unique constraint/i.test(message)) {
    return NextResponse.json(
      { error: "Unique constraint violation", detail: message },
      { status: 409 }
    );
  }
  return null;
}
