import "server-only";
import crypto from "node:crypto";
import { eq, lt, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { isFlagEnabled } from "@/lib/api/flags";
import { hashIp } from "@/lib/auth/login-events";
import { networkOf } from "@/lib/geo/ip-network";
import { RUN_GAP_MS } from "./scoring";

/** Records who is pulling video. The only writer of `restream_activity`. */

export const SOURCE_ALARM_FLAG = "restream_source_alarm";

export interface Sighting {
  userId: string | null;
  ip: string | null;
  userAgent: string | null;
  playerBeats?: number;
  masterRequests?: number;
  segmentRequests?: number;
  /** When the first and last of these happened. Defaults to now. */
  from?: number;
  at?: number;
}

/**
 * The viewer's address. Caddy names the machine that connected (`x-real-ip`); only when that machine is Cloudflare
 * is Cloudflare's word for the visitor taken, so the header cannot be made up by connecting directly.
 */
export async function requestIp(headers: Headers): Promise<string | null> {
  const forwarded = headers.get("x-forwarded-for")?.split(",").pop()?.trim() || null;
  const peer = headers.get("x-real-ip") ?? forwarded;
  const visitor = headers.get("cf-connecting-ip");
  if (!visitor) return peer;
  const network = await networkOf(peer);
  return !network || network.asn === 13335 ? visitor : peer;
}

export async function recordSighting(s: Sighting): Promise<void> {
  if (!s.ip) return;
  const at = s.at ?? Date.now();
  const from = s.from ?? at;
  const ipHash = hashIp(s.ip);
  const userAgent = (s.userAgent ?? "").slice(0, 300);
  const key = crypto.createHash("sha256").update(`${s.userId ?? ""}\n${ipHash}\n${userAgent}`).digest("hex");
  const network = await networkOf(s.ip);
  const seen = new Date(at).toISOString();
  const started = new Date(from).toISOString();
  const beats = s.playerBeats ?? 0;
  const masters = s.masterRequests ?? 0;
  const segments = s.segmentRequests ?? 0;
  const t = schema.restreamActivity;
  // A run is broken when nothing was seen for longer than the gap: it and its counts start again.
  const broken = sql`${t.lastSeenAt} < ${new Date(from - RUN_GAP_MS).toISOString()}`;

  await db
    .insert(t)
    .values({
      key,
      userId: s.userId,
      ipHash,
      userAgent,
      asn: network?.asn ?? null,
      asOrg: network?.org ?? null,
      firstSeenAt: started,
      runStartedAt: started,
      lastSeenAt: seen,
      playerBeats: beats,
      masterRequests: masters,
      segmentRequests: segments,
    })
    .onConflictDoUpdate({
      target: t.key,
      set: {
        runStartedAt: sql`case when ${broken} then ${started} else ${t.runStartedAt} end`,
        lastSeenAt: sql`greatest(${t.lastSeenAt}, ${seen})`,
        playerBeats: sql`case when ${broken} then ${beats} else ${t.playerBeats} + ${beats} end`,
        masterRequests: sql`case when ${broken} then ${masters} else ${t.masterRequests} + ${masters} end`,
        segmentRequests: sql`case when ${broken} then ${segments} else ${t.segmentRequests} + ${segments} end`,
      },
    });
}

/** Sightings from a request are written at most once a minute per source, so a busy player costs one row write. */
const WRITE_EVERY_MS = 60_000;
const pending = new Map<string, { writtenAt: number; beats: number; masters: number }>();
let prunedAt = 0;

/**
 * Note a player beat or a master playlist request. Never throws and never delays the caller's answer: the alarm is
 * not worth a second of anybody's video.
 */
export function noteRequest(
  headers: Headers,
  userId: string | null,
  kind: "beat" | "master",
): void {
  void (async () => {
    const ip = await requestIp(headers);
    if (!ip) return;
    const userAgent = headers.get("user-agent");
    const id = `${userId ?? ""}|${ip}|${userAgent ?? ""}`;
    const now = Date.now();
    const entry = pending.get(id) ?? { writtenAt: 0, beats: 0, masters: 0 };
    if (kind === "beat") entry.beats++;
    else entry.masters++;
    if (pending.size > 20_000) pending.clear();
    pending.set(id, entry);
    if (now - entry.writtenAt < WRITE_EVERY_MS) return;
    const { beats, masters } = entry;
    pending.set(id, { writtenAt: now, beats: 0, masters: 0 });
    // Here as well as in the cron job, so the limit holds on a server without the cron line.
    if (now - prunedAt > 3600_000) {
      prunedAt = now;
      await pruneActivity(now);
    }
    if (!(await isFlagEnabled(SOURCE_ALARM_FLAG, true))) return;
    await recordSighting({ userId, ip, userAgent, playerBeats: beats, masterRequests: masters, at: now });
  })().catch((err) => console.warn("[restream-watch] sighting not recorded:", err instanceof Error ? err.message : err));
}

export async function pruneActivity(now: number = Date.now()): Promise<void> {
  const cutoff = new Date(now - 7 * 24 * 3600_000).toISOString();
  await db.delete(schema.restreamActivity).where(lt(schema.restreamActivity.lastSeenAt, cutoff));
}

export async function forgetActivityFor(userId: string): Promise<void> {
  await db.delete(schema.restreamActivity).where(eq(schema.restreamActivity.userId, userId));
}
