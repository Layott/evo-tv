import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, gt, inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { ownedKeyFromUrl, storage, usingSpaces } from "@/lib/storage";
import { makePrivate, makePublic } from "@/lib/storage/spaces";
import { apiOrigin } from "@/lib/video/playback-url";
import { recordingIdFromPath, setRecordingPrivate, setRecordingPublic } from "@/lib/recordings/service";
import { decide, EMPTY_BOOK, itemKey, type Target } from "./rules";
import { itemsOnSale, loadPaidBook, targetFor, type ItemRef } from "./service";
import { mintMediaToken, type MediaClaims } from "./token";

/**
 * Delivery for paid items. Deciding who may play is `rules.ts`; this makes sure the bytes obey it.
 *
 * - A live stream on sale: nginx's own files are refused by the edge (a marker file per stream, read by Caddy) and
 *   served only under /hls/t/<token>/, which Caddy asks the app about on every request.
 * - A recorded video on sale: its storage objects are private, and the player is given our address, which answers
 *   with a signed link that lasts minutes.
 */

/* ---------------------------------------------------------------- live: edge markers */

/** A folder shared with the edge. A file named after a stream means "this stream's plain files are refused". */
const gateDir = () => process.env.HLS_GATE_DIR ?? "";

export async function syncGateMarkers(): Promise<void> {
  const dir = gateDir();
  if (!dir) return;
  const wanted = new Set(
    [...(await itemsOnSale()).keys()].filter((k) => k.startsWith("stream:")).map((k) => k.slice("stream:".length)),
  );
  await fs.mkdir(dir, { recursive: true });
  const have = await fs.readdir(dir);
  for (const id of wanted) if (!have.includes(id)) await fs.writeFile(path.join(dir, id), "");
  for (const name of have) if (!wanted.has(name)) await fs.rm(path.join(dir, name), { force: true });
}

/** Written before a live option goes on sale, so there is never a moment it is sold and still open. */
export async function markStreamGated(streamId: string): Promise<void> {
  const dir = gateDir();
  if (!dir) return;
  if (!/^[A-Za-z0-9_-]+$/.test(streamId)) throw new Error("unexpected stream id");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, streamId), "");
}

/** nginx's playlist address with the token folder in it, or null when the address is not our own ingest. */
export function gatedHlsPath(hlsPath: string, token: string): string | null {
  const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
  if (!base || !hlsPath.startsWith(`${base}/`)) return null;
  return `${base}/t/${token}/${hlsPath.slice(base.length + 1)}`;
}

/** For the server's own reads of a gated stream (the master it filters, the liveness sweep). */
export function internalHlsPath(streamId: string, hlsPath: string): string {
  const token = mintMediaToken({ kind: "stream", id: streamId, userId: "", sessionId: "internal", hd: true });
  return gatedHlsPath(hlsPath, token) ?? hlsPath;
}

/* ---------------------------------------------------------------- addresses handed to players */

export type Holder = Pick<MediaClaims, "userId" | "sessionId" | "hd">;

export const liveMasterUrl = (streamId: string, who: Holder) =>
  `${apiOrigin()}/api/hls/${encodeURIComponent(streamId)}/master.m3u8?t=${mintMediaToken({ kind: "stream", id: streamId, ...who })}`;

export const replayUrl = (recordingId: string, who: Holder) =>
  `${apiOrigin()}/api/replays/${encodeURIComponent(recordingId)}/master.m3u8?t=${mintMediaToken({ kind: "replay", id: recordingId, ...who })}`;

const FILE_EXT = /\.(mp4|m4v|mov|webm)$/i;

/** The storage key of a single video file of ours, or null. */
export function gateableKey(url: string): string | null {
  const key = ownedKeyFromUrl(url);
  return key && FILE_EXT.test(key.split("?")[0]!) && !key.includes("..") ? key : null;
}

/** Our address for a paid video, or "" when its file is somewhere we cannot close. */
export function gatedVideoUrl(kind: "vod" | "episode", id: string, stored: string[], who: Holder): string {
  const replay = stored.map(recordingIdFromPath).find(Boolean);
  if (replay) return replayUrl(replay, who);
  for (const url of stored) {
    const key = gateableKey(url);
    if (key) {
      const token = mintMediaToken({ kind, id, ...who });
      return `${apiOrigin()}/api/media/${token}/video.${FILE_EXT.exec(key)![1]!.toLowerCase()}`;
    }
  }
  return "";
}

/** A recording segment's address for a player holding `token`. */
export const segmentUrl = (token: string, key: string) =>
  `${apiOrigin()}/api/media/${token}/s/${key.split("/").map(encodeURIComponent).join("/")}`;

/* ---------------------------------------------------------------- may this token still play */

const CHECK_TTL_MS = 30_000;
const checked = new Map<string, { at: number; ok: boolean }>();

export function forgetGateChecks(): void {
  checked.clear();
}

async function targetOfClaims(claims: MediaClaims): Promise<Target | null> {
  if (claims.kind !== "replay") return targetFor({ type: claims.kind, id: claims.id });
  const [rec] = await db
    .select({ vodId: schema.streamRecordings.vodId, streamId: schema.streamRecordings.streamId })
    .from(schema.streamRecordings)
    .where(eq(schema.streamRecordings.id, claims.id))
    .limit(1);
  if (!rec) return null;
  // Rewinding a broadcast that is still on air is watching it.
  return rec.vodId ? targetFor({ type: "vod", id: rec.vodId }) : { type: "stream", id: rec.streamId };
}

async function check(claims: MediaClaims): Promise<boolean> {
  const [session] = await db
    .select({ role: schema.user.role })
    .from(schema.session)
    .innerJoin(schema.user, eq(schema.user.id, schema.session.userId))
    .where(
      and(
        eq(schema.session.id, claims.sessionId),
        eq(schema.session.userId, claims.userId),
        gt(schema.session.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!session) return false;
  const target = await targetOfClaims(claims);
  if (!target) return false;
  const decision = decide(await loadPaidBook({ id: claims.userId, role: session.role }), target);
  // Not on sale: the token was only ever minted for somebody allowed to watch.
  return !decision.paid || decision.allowed;
}

export async function mayStillPlay(claims: MediaClaims, now: number = Date.now()): Promise<boolean> {
  if (claims.sessionId === "internal") return true;
  const key = `${claims.sessionId}|${claims.kind}|${claims.id}`;
  const hit = checked.get(key);
  if (hit && now - hit.at < CHECK_TTL_MS) return hit.ok;
  const ok = await check(claims);
  if (checked.size > 10_000) checked.clear();
  checked.set(key, { at: now, ok });
  return ok;
}

/* ---------------------------------------------------------------- closing and reopening files */

async function itemMedia(item: ItemRef): Promise<{ urls: string[]; recordingIds: string[]; isStream: boolean }> {
  if (item.type === "vod") {
    const [v] = await db.select().from(schema.vods).where(eq(schema.vods.id, item.id)).limit(1);
    return {
      urls: v && !v.recordingId ? [v.hlsPath, v.mp4Path].filter(Boolean) : [],
      recordingIds: v?.recordingId ? [v.recordingId] : [],
      isStream: false,
    };
  }
  if (item.type === "episode") {
    const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, item.id)).limit(1);
    const url = e?.hlsUrl ?? "";
    const rec = recordingIdFromPath(url);
    return { urls: url && !rec ? [url] : [], recordingIds: rec ? [rec] : [], isStream: false };
  }
  return { urls: [], recordingIds: [], isStream: true };
}

/** Why this item cannot be sold, in the admin's words, or null when it can. */
export async function cannotGate(item: ItemRef): Promise<string | null> {
  if (item.type === "stream") {
    const [s] = await db.select().from(schema.streams).where(eq(schema.streams.id, item.id)).limit(1);
    if (!s) return "That stream was not found.";
    if (s.isMainChannel) return "The 24/7 channel cannot be sold.";
    const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
    const ours = s.hlsPath ? Boolean(base && s.hlsPath.startsWith(`${base}/`)) : s.ingestKind === "rtmp";
    if (!ours) return "Only a stream sent to our own server can be sold: we cannot close somebody else's address.";
    if (process.env.NODE_ENV === "production" && !gateDir()) {
      return "The server is not set up to close paid streams yet (HLS_GATE_DIR).";
    }
    return null;
  }
  const media = await itemMedia(item);
  if (media.recordingIds.length > 0) return null;
  if (media.urls.length === 0) return "Add the video before putting a price on it.";
  return media.urls.every((u) => gateableKey(u))
    ? null
    : "Only an uploaded video file or a replay can be sold: we cannot close an outside link or a playlist.";
}

/** Recordings of a stream whose replays are sold with it: the ones on air or over since it went on sale. */
async function recordingsOfStream(streamId: string, since: string): Promise<string[]> {
  const r = schema.streamRecordings;
  const rows = await db
    .select({ id: r.id, endedAt: r.endedAt })
    .from(r)
    .where(and(eq(r.streamId, streamId), inArray(r.status, ["recording", "finalizing", "ready"])));
  return rows.filter((x) => x.endedAt === null || Date.parse(x.endedAt) >= Date.parse(since)).map((x) => x.id);
}

/**
 * Close the files of an item that has just gone on sale. Safe to run again: the reminders job calls it every
 * fifteen minutes for everything on sale, which finishes anything a restart interrupted.
 */
export async function protectItemMedia(item: ItemRef): Promise<void> {
  const media = await itemMedia(item);
  let recordingIds = media.recordingIds;
  if (media.isStream) {
    await markStreamGated(item.id);
    const since = (await itemsOnSale()).get(itemKey("stream", item.id))?.since;
    recordingIds = since ? await recordingsOfStream(item.id, since) : [];
  }
  for (const id of recordingIds) await setRecordingPrivate(id);
  if (!usingSpaces) return;
  for (const url of media.urls) {
    const key = gateableKey(url);
    if (key) await makePrivate(key);
  }
}

/**
 * Recordings stored closed that nothing sells any more go back to public: a free replay is opened by the plain
 * address, which the gate for closed recordings would refuse from a player that sends no session.
 */
export async function reopenUnsoldRecordings(): Promise<void> {
  const r = schema.streamRecordings;
  const closed = await db
    .select({ id: r.id, vodId: r.vodId, streamId: r.streamId })
    .from(r)
    .where(eq(r.privateSegments, true));
  if (closed.length === 0) return;
  const onSale = await itemsOnSale();
  for (const rec of closed) {
    const target = rec.vodId
      ? await targetFor({ type: "vod", id: rec.vodId })
      : ({ type: "stream", id: rec.streamId } as const);
    if (target && decide({ ...EMPTY_BOOK, onSale }, target).paid) continue;
    // A removed video keeps its files closed: deleting it must not publish them.
    if (target) await setRecordingPublic(rec.id);
  }
}

/** Reopen what nothing sells any more. */
export async function releaseItemMedia(item: ItemRef): Promise<void> {
  if ((await itemsOnSale()).has(itemKey(item.type, item.id))) return;
  await syncGateMarkers();
  await reopenUnsoldRecordings();
  if (!usingSpaces) return;
  for (const url of (await itemMedia(item)).urls) {
    const key = gateableKey(url);
    if (key && (await storage.exists(key))) await makePublic(key);
  }
}

export async function protectEverythingOnSale(): Promise<{ items: number; failed: number }> {
  const keys = [...(await itemsOnSale()).keys()];
  let failed = 0;
  await syncGateMarkers();
  await reopenUnsoldRecordings().catch((err) => console.error("could not reopen recordings", (err as Error).message));
  for (const key of keys) {
    const at = key.indexOf(":");
    await protectItemMedia({ type: key.slice(0, at) as ItemRef["type"], id: key.slice(at + 1) }).catch((err) => {
      failed += 1;
      console.error("could not close paid media", key, (err as Error).message);
    });
  }
  return { items: keys.length, failed };
}

/** Uploaded files that are sold: the local development file route refuses them. */
export async function isSoldFile(key: string): Promise<boolean> {
  for (const k of (await itemsOnSale()).keys()) {
    const at = k.indexOf(":");
    const media = await itemMedia({ type: k.slice(0, at) as ItemRef["type"], id: k.slice(at + 1) });
    if (media.urls.some((u) => gateableKey(u) === key)) return true;
  }
  return false;
}

export async function isStreamOnSale(streamId: string): Promise<boolean> {
  return (await itemsOnSale()).has(itemKey("stream", streamId));
}

/** The address the server reads a stream's manifest at: through the gate when it is sold, as before when not. */
export async function serverHlsPath(streamId: string, hlsPath: string): Promise<string> {
  return (await isStreamOnSale(streamId)) ? internalHlsPath(streamId, hlsPath) : hlsPath;
}
