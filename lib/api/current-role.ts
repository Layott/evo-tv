import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";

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
