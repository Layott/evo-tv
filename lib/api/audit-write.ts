import "server-only";
import { db, schema } from "@/lib/db";
import { eq } from "drizzle-orm";
import { diffFields, requestOrigin } from "@/lib/api/audit-diff";
import { sectionForAudit } from "@/lib/api/audit-section";
import { generateId } from "@/lib/api/ids";

/**
 * The one writer of `audit_log`.
 *
 * There used to be two functions called `writeAudit`, one in `lib/api/admin.ts`
 * that recorded the caller's ip and user agent and one in `lib/api/audit.ts`
 * that did not, so rows written through the second could not say which device
 * made the change. Both paths now re-export this one.
 *
 * Best-effort: an audit failure never blocks the mutation it describes.
 */
export async function writeAudit(params: {
  /** Null for the system (cron, scripts). */
  actorId: string | null;
  /** The role held at the time. History does not move when somebody is promoted. */
  actorRole?: string | null;
  /** Which room this belonged to, so the log can be read one room at a time. */
  capability?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  /** Whole rows; what is stored is decided by `diffFields`. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  meta?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const changed = diffFields(params.before, params.after);
    let ip: string | null = null;
    let userAgent: string | null = null;
    try {
      const { headers } = await import("next/headers");
      ({ ip, userAgent } = requestOrigin(await headers()));
    } catch {
      // Outside a request (a cron job, a script). The action still gets logged.
    }
    await db.insert(schema.auditLog).values({
      id: generateId("audit"),
      actorId: params.actorId,
      actorRole: params.actorRole ?? (await roleAtTimeOf(params.actorId)),
      capability: params.capability ?? sectionForAudit(params.action, params.targetType),
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      before: changed?.before ?? null,
      after: changed?.after ?? null,
      ip,
      userAgent,
      meta: (params.meta ?? null) as Record<string, unknown> | null,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Swallow audit errors so they cannot break the primary mutation.
  }
}

/** Read at write time: the value held now is what the column means. */
async function roleAtTimeOf(actorId: string | null): Promise<string | null> {
  if (!actorId) return "system";
  const row = (
    await db
      .select({ role: schema.user.role })
      .from(schema.user)
      .where(eq(schema.user.id, actorId))
      .limit(1)
  )[0];
  return row?.role ?? null;
}
