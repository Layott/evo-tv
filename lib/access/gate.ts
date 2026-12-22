import "server-only";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { ownedKeyFromUrl, usingSpaces } from "@/lib/storage";
import { makePrivate } from "@/lib/storage/spaces";
import { apiOrigin } from "@/lib/video/playback-url";
import { recordingIdFromPath, setRecordingPrivate } from "@/lib/recordings/service";
import type { ItemRef } from "./service";
import { mintMediaToken, type MediaClaims, type ResourceKind } from "./token";

/**
 * Delivery for every video (owner, 22 December 2026: sign in to watch anything). Who may play is decided in
 * `check.ts`; this makes sure the bytes obey it.
 *
 * - Live: nginx's files are served only under /hls/t/<token>/, which Caddy asks the app about on every request.
 *   Everything else under /hls is refused by the edge.
 * - Recordings and uploaded videos: the storage objects are private, and the player is given our address, which
 *   answers with a signed link that lasts minutes.
 */

/* ---------------------------------------------------------------- live */

/** nginx's playlist address with the token folder in it, or null when the address is not our own ingest. */
export function gatedHlsPath(hlsPath: string, token: string): string | null {
  const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
  if (!base || !hlsPath.startsWith(`${base}/`)) return null;
  return `${base}/t/${token}/${hlsPath.slice(base.length + 1)}`;
}

/** For the server's own reads of a stream (the master it filters, the liveness sweep). */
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

/**
 * Our address for a video we hold (a replay, or an uploaded file), "" when the viewer has no session to bind it to,
 * and null when nothing in `stored` is ours to close (an outside link).
 */
export function gatedVideoUrl(
  kind: Extract<ResourceKind, "vod" | "episode" | "clip">,
  id: string,
  stored: string[],
  who: Holder | undefined,
): string | null {
  const replay = stored.map(recordingIdFromPath).find(Boolean);
  if (replay) return who ? replayUrl(replay, who) : "";
  for (const url of stored) {
    const key = gateableKey(url);
    if (key) {
      if (!who) return "";
      const token = mintMediaToken({ kind, id, ...who });
      return `${apiOrigin()}/api/media/${token}/video.${FILE_EXT.exec(key)![1]!.toLowerCase()}`;
    }
  }
  return null;
}

/** A recording segment's address for a player holding `token`. */
export const segmentUrl = (token: string, key: string) =>
  `${apiOrigin()}/api/media/${token}/s/${key.split("/").map(encodeURIComponent).join("/")}`;

/* ---------------------------------------------------------------- closing files */

/** Every uploaded file and recording that is a video somebody signs in to watch. */
async function videoFiles(only?: ItemRef): Promise<{ urls: string[]; recordingIds: string[] }> {
  const urls: string[] = [];
  const recordingIds: string[] = [];
  const add = (...stored: (string | null)[]) => {
    for (const url of stored) {
      if (!url) continue;
      const rec = recordingIdFromPath(url);
      if (rec) recordingIds.push(rec);
      else urls.push(url);
    }
  };
  const one = (type: ItemRef["type"]) => !only || only.type === type;
  if (one("vod")) {
    const t = schema.vods;
    const rows = await db.select().from(t).where(only ? eq(t.id, only.id) : undefined);
    for (const v of rows) {
      if (v.recordingId) recordingIds.push(v.recordingId);
      else add(v.hlsPath, v.mp4Path);
    }
  }
  if (one("episode")) {
    const t = schema.episodes;
    for (const e of await db.select().from(t).where(only ? eq(t.id, only.id) : undefined)) add(e.hlsUrl);
  }
  if (!only) {
    for (const c of await db.select({ url: schema.clips.mp4Path }).from(schema.clips)) add(c.url);
  }
  return { urls, recordingIds };
}

/** Ad creatives and the off-air loop play to everybody, so a file they use stays public. */
async function publicOnPurpose(): Promise<Set<string>> {
  const rows = await db.select({ url: schema.ads.mediaUrl }).from(schema.ads);
  return new Set(rows.map((r) => gateableKey(r.url)).filter((k): k is string => k !== null));
}

async function close(urls: string[]): Promise<number> {
  if (!usingSpaces) return 0;
  const keep = await publicOnPurpose();
  let failed = 0;
  for (const url of urls) {
    const key = gateableKey(url);
    if (!key || keep.has(key)) continue;
    await makePrivate(key).catch((err) => {
      failed += 1;
      console.error("could not close a video file", key, (err as Error).message);
    });
  }
  return failed;
}

/** Recordings not yet marked closed. The mark is made only once every segment is closed, so a failure is retried. */
async function closeRecordings(where?: { streamId: string } | { ids: string[] }): Promise<number> {
  const r = schema.streamRecordings;
  const scope = !where ? undefined : "streamId" in where ? eq(r.streamId, where.streamId) : inArray(r.id, where.ids);
  if (where && "ids" in where && where.ids.length === 0) return 0;
  const open = await db
    .select({ id: r.id })
    .from(r)
    .where(and(eq(r.privateSegments, false), ne(r.status, "discarded"), scope));
  let failed = 0;
  for (const rec of open) {
    await setRecordingPrivate(rec.id).catch((err) => {
      failed += 1;
      console.error("could not close a recording", rec.id, (err as Error).message);
    });
  }
  return failed;
}

/** Close one item's files now: called when a video is saved or priced. Throws when a file stays open. */
export async function protectItemMedia(item: ItemRef): Promise<void> {
  if (item.type === "stream") {
    if (await closeRecordings({ streamId: item.id })) throw new Error("recording left open");
    return;
  }
  const media = await videoFiles(item);
  const failed = (await close(media.urls)) + (await closeRecordings({ ids: media.recordingIds }));
  if (failed) throw new Error(`${failed} file(s) left open`);
}

let sweeping: Promise<{ files: number; failed: number }> | null = null;

/** Close everything still open. The reminders job starts it every fifteen minutes; one sweep runs at a time. */
export function protectAllVideo(): Promise<{ files: number; failed: number }> {
  sweeping ??= (async () => {
    const media = await videoFiles();
    const failed = (await close(media.urls)) + (await closeRecordings());
    return { files: media.urls.length + media.recordingIds.length, failed };
  })().finally(() => {
    sweeping = null;
  });
  return sweeping;
}

/** An uploaded file that is somebody's video: the local development file route refuses it. */
export async function isVideoFile(key: string): Promise<boolean> {
  if ((await publicOnPurpose()).has(key)) return false;
  return (await videoFiles()).urls.some((u) => gateableKey(u) === key);
}
