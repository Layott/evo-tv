import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { generateKey, isScope, parseKey, verifyKey, type PlayoutScope } from "./key-format";

/**
 * The one owner of `playout_keys`. Routes ask this module; nothing else writes
 * the table. A key is returned in full exactly once, from `createKey`.
 */
type Row = typeof schema.playoutKeys.$inferSelect;

export interface KeyView {
  id: string;
  label: string;
  hint: string;
  streamId: string;
  channelName: string;
  scopes: PlayoutScope[];
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  status: "active" | "revoked";
}

function iso(v: string | null): string | null {
  if (!v) return null;
  const t = new Date(v);
  return Number.isNaN(t.getTime()) ? v : t.toISOString();
}

/** The row as the audit log should see it: the hash never, the prefix is public. */
export function auditShape(r: Row): Record<string, unknown> {
  return {
    label: r.label,
    streamId: r.streamId,
    scopes: r.scopes,
    prefix: r.keyPrefix,
    revokedAt: iso(r.revokedAt),
  };
}

export async function listKeys(): Promise<KeyView[]> {
  const rows = await db
    .select({ k: schema.playoutKeys, channelName: schema.streams.title })
    .from(schema.playoutKeys)
    .leftJoin(schema.streams, eq(schema.streams.id, schema.playoutKeys.streamId))
    .orderBy(desc(schema.playoutKeys.createdAt));
  return rows.map(({ k, channelName }) => ({
    id: k.id,
    label: k.label,
    hint: `evtv_pk_${k.keyPrefix}_...`,
    streamId: k.streamId,
    channelName: channelName ?? "(channel removed)",
    scopes: k.scopes.filter(isScope),
    createdAt: iso(k.createdAt) ?? k.createdAt,
    lastUsedAt: iso(k.lastUsedAt),
    lastUsedIp: k.lastUsedIp,
    revokedAt: iso(k.revokedAt),
    status: k.revokedAt ? "revoked" : "active",
  }));
}

export async function createKey(input: {
  label: string;
  streamId: string;
  scopes: PlayoutScope[];
  createdBy: string | null;
}): Promise<{ row: Row; key: string }> {
  const { key, prefix, hash } = generateKey();
  const [row] = await db
    .insert(schema.playoutKeys)
    .values({
      id: generateId("pkey"),
      label: input.label,
      keyPrefix: prefix,
      keyHash: hash,
      streamId: input.streamId,
      scopes: input.scopes,
      createdBy: input.createdBy,
    })
    .returning();
  return { row, key };
}

export async function getKeyRow(id: string): Promise<Row | undefined> {
  return (await db.select().from(schema.playoutKeys).where(eq(schema.playoutKeys.id, id)).limit(1))[0];
}

/** Sets revoked_at. Returns the row as it was, or undefined when there is nothing to revoke. */
export async function revokeKey(id: string): Promise<{ before: Row; after: Row } | undefined> {
  const before = await getKeyRow(id);
  if (!before || before.revokedAt) return undefined;
  const [after] = await db
    .update(schema.playoutKeys)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(schema.playoutKeys.id, id), isNull(schema.playoutKeys.revokedAt)))
    .returning();
  return after ? { before, after } : undefined;
}

export interface AuthedKey {
  keyId: string;
  label: string;
  scopes: PlayoutScope[];
  stream: { id: string; name: string };
}

/**
 * Resolve a presented key to the channel it may write. Null for a malformed,
 * unknown, revoked or orphaned key; the caller answers all four the same way so
 * nothing says which one it was.
 */
export async function resolveKey(presented: string): Promise<AuthedKey | null> {
  const parsed = parseKey(presented);
  if (!parsed) return null;
  const rows = await db
    .select({ k: schema.playoutKeys, name: schema.streams.title, deletedAt: schema.streams.deletedAt })
    .from(schema.playoutKeys)
    .leftJoin(schema.streams, eq(schema.streams.id, schema.playoutKeys.streamId))
    .where(eq(schema.playoutKeys.keyPrefix, parsed.prefix))
    .limit(1);
  const hit = rows[0];
  // The hash compare is constant time and only runs against a real row.
  if (!hit || !verifyKey(presented, hit.k.keyHash)) return null;
  if (hit.k.revokedAt || hit.name == null || hit.deletedAt) return null;
  return {
    keyId: hit.k.id,
    label: hit.k.label,
    scopes: hit.k.scopes.filter(isScope),
    stream: { id: hit.k.streamId, name: hit.name },
  };
}

/** Stamp the key as used. Throttled to once a half minute unless the address changed. */
export async function touchKey(keyId: string, ip: string | null): Promise<void> {
  const row = await getKeyRow(keyId);
  if (!row) return;
  const last = row.lastUsedAt ? new Date(row.lastUsedAt).getTime() : 0;
  if (Date.now() - last < 30_000 && row.lastUsedIp === ip) return;
  await db
    .update(schema.playoutKeys)
    .set({ lastUsedAt: new Date().toISOString(), lastUsedIp: ip })
    .where(eq(schema.playoutKeys.id, keyId));
}
