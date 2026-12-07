import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box";
import { keyLast4, type Platform } from "./platforms";

/**
 * The one owner of `stream_destinations`. Routes ask this module; nothing else
 * writes the table, and nothing but `relayPlan` ever decrypts a key.
 */
type Row = typeof schema.streamDestinations.$inferSelect;

/** What the admin screen gets. No ciphertext, no key: only the last four characters. */
export interface DestinationView {
  id: string;
  streamId: string;
  platform: Platform;
  label: string;
  ingestUrl: string;
  keyHint: string;
  enabled: boolean;
  lastStatus: Row["lastStatus"];
  lastError: string | null;
  lastStartedAt: string | null;
  lastStatusAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toView(r: Row): DestinationView {
  return {
    id: r.id,
    streamId: r.streamId,
    platform: r.platform,
    label: r.label,
    ingestUrl: r.ingestUrl,
    keyHint: r.keyLast4 ? `••••${r.keyLast4}` : "",
    enabled: r.enabled,
    lastStatus: r.lastStatus,
    lastError: r.lastError,
    lastStartedAt: r.lastStartedAt,
    lastStatusAt: r.lastStatusAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** The row as the audit log should see it: never the key, plain or encrypted. */
export function auditShape(r: Row): Record<string, unknown> {
  return {
    platform: r.platform,
    label: r.label,
    ingestUrl: r.ingestUrl,
    enabled: r.enabled,
    // No ciphertext either: the last four characters say a key changed, nothing more.
    keyLast4: r.keyLast4,
  };
}

export async function listForStream(streamId: string): Promise<Row[]> {
  return db.select().from(schema.streamDestinations).where(eq(schema.streamDestinations.streamId, streamId)).orderBy(schema.streamDestinations.createdAt);
}

export async function getOne(streamId: string, id: string): Promise<Row | undefined> {
  return (
    await db
      .select()
      .from(schema.streamDestinations)
      .where(and(eq(schema.streamDestinations.id, id), eq(schema.streamDestinations.streamId, streamId)))
      .limit(1)
  )[0];
}

export async function createDestination(input: {
  streamId: string;
  platform: Platform;
  label: string;
  ingestUrl: string;
  key: string;
  enabled: boolean;
}): Promise<Row> {
  const now = new Date().toISOString();
  const row = {
    id: generateId("dest"),
    streamId: input.streamId,
    platform: input.platform,
    label: input.label,
    ingestUrl: input.ingestUrl,
    streamKeyEnc: encryptSecret(input.key),
    keyLast4: keyLast4(input.key),
    enabled: input.enabled,
    lastStatus: "idle" as const,
    lastError: null,
    lastStartedAt: null,
    lastStatusAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(schema.streamDestinations).values(row);
  return row;
}

export async function updateDestination(
  existing: Row,
  patch: { label?: string; ingestUrl?: string; enabled?: boolean; key?: string; platform?: Platform },
): Promise<Row> {
  const next: Row = { ...existing, updatedAt: new Date().toISOString() };
  if (patch.label !== undefined) next.label = patch.label;
  if (patch.ingestUrl !== undefined) next.ingestUrl = patch.ingestUrl;
  if (patch.platform !== undefined) next.platform = patch.platform;
  if (patch.enabled !== undefined) {
    next.enabled = patch.enabled;
    // Switching off reads as stopped straight away; the relay confirms within its poll.
    if (!patch.enabled) next.lastStatus = "stopped";
  }
  if (patch.key !== undefined) {
    next.streamKeyEnc = encryptSecret(patch.key);
    next.keyLast4 = keyLast4(patch.key);
    next.lastError = null;
  }
  const { id: _id, streamId: _sid, createdAt: _c, ...set } = next;
  await db.update(schema.streamDestinations).set(set).where(eq(schema.streamDestinations.id, existing.id));
  return next;
}

export async function deleteDestination(id: string): Promise<void> {
  await db.delete(schema.streamDestinations).where(eq(schema.streamDestinations.id, id));
}

/** Plain key, for the relay only. */
export function plainKey(r: Row): string {
  return decryptSecret(r.streamKeyEnc);
}

/** A plan poll from the relay or the transcoder. Best effort: never fails the poll. */
export async function markAgentSeen(name: "relay" | "ladder"): Promise<void> {
  const now = new Date().toISOString();
  try {
    await db
      .insert(schema.restreamAgents)
      .values({ name, lastSeenAt: now })
      .onConflictDoUpdate({ target: schema.restreamAgents.name, set: { lastSeenAt: now } });
  } catch {
    // The table is a status light; a failed write must not stop streams going out.
  }
}

/** How long ago an agent last polled counts as running. The agents poll every 5 seconds. */
export const AGENT_FRESH_MS = 60_000;

export async function agentStatus(): Promise<{ relay: string | null; ladder: string | null }> {
  const rows = await db.select().from(schema.restreamAgents);
  const at = (n: string) => rows.find((r) => r.name === n)?.lastSeenAt ?? null;
  return { relay: at("relay"), ladder: at("ladder") };
}

export function isFresh(iso: string | null, now = Date.now()): boolean {
  return !!iso && now - Date.parse(iso) < AGENT_FRESH_MS;
}
