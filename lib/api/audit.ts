import "server-only";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/lib/db";

export type AuditRow = typeof schema.auditLog.$inferSelect;

export interface ListAuditOptions {
  limit?: number;
  offset?: number;
  actorId?: string | null;
  targetType?: string;
}

export async function listAudit(
  opts: ListAuditOptions = {}
): Promise<{ rows: AuditRow[]; total: number }> {
  const limit = Math.max(1, Math.min(500, Math.trunc(opts.limit ?? 100)));
  const offset = Math.max(0, Math.trunc(opts.offset ?? 0));

  const conds: SQL[] = [];
  if (opts.actorId) conds.push(eq(schema.auditLog.actorId, opts.actorId));
  if (opts.targetType)
    conds.push(eq(schema.auditLog.targetType, opts.targetType));

  const whereClause = conds.length > 0 ? and(...conds) : undefined;

  const rows = whereClause
    ? await db
        .select()
        .from(schema.auditLog)
        .where(whereClause)
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(limit)
        .offset(offset)
    : await db
        .select()
        .from(schema.auditLog)
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(limit)
        .offset(offset);

  const totalRow = whereClause
    ? (
        await db
          .select({ c: sql<number>`count(*)` })
          .from(schema.auditLog)
          .where(whereClause)
          .limit(1)
      )[0]
    : (
        await db
          .select({ c: sql<number>`count(*)` })
          .from(schema.auditLog)
          .limit(1)
      )[0];

  return { rows, total: Number(totalRow?.c ?? 0) };
}

/**
 * The one writer lives in `lib/api/audit-write.ts` and is shared with
 * `lib/api/admin.ts`. It is best-effort: a failed audit insert no longer
 * rejects here, so it cannot fail the mutation it describes.
 */
export { writeAudit } from "@/lib/api/audit-write";
