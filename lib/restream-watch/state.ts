import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";

/** Small facts the watchers keep between runs. */

export async function readState<T>(key: string): Promise<T | null> {
  const [row] = await db.select().from(schema.restreamState).where(eq(schema.restreamState.key, key)).limit(1);
  return row ? (row.value as T) : null;
}

export async function writeState(key: string, value: unknown, now: Date = new Date()): Promise<void> {
  const updatedAt = now.toISOString();
  await db
    .insert(schema.restreamState)
    .values({ key, value, updatedAt })
    .onConflictDoUpdate({ target: schema.restreamState.key, set: { value, updatedAt } });
}
