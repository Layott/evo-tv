import "server-only";
import { db, schema } from "@/lib/db";
import { diffFields, redactSecrets, requestOrigin } from "@/lib/api/audit-diff";
import { currentRole } from "@/lib/api/current-role";
import { log } from "@/lib/log";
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
 * Best-effort: an audit failure never blocks the mutation it describes, but it is
 * logged loudly (`audit.write_failed`) so a lost row is never silent. Every
 * caller already ignored the old return value or swallowed the old throw.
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
      actorRole: params.actorRole ?? (params.actorId ? await currentRole(params.actorId) : "system"),
      capability: params.capability ?? sectionForAudit(params.action, params.targetType),
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      before: changed?.before ?? null,
      after: changed?.after ?? null,
      ip,
      userAgent,
      meta: params.meta ? redactSecrets(params.meta) : null,
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    // The admin action must not fail because its log could not be written, but
    // a lost audit row must never be silent. Log what was lost, never the
    // before/after payload (it can hold personal data) or any secret.
    log.error("audit.write_failed", {
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      actorId: params.actorId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
