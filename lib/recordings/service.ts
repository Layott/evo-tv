import "server-only";

import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { storage, usingSpaces } from "@/lib/storage";
import { makePrivate, reopen } from "@/lib/storage/spaces";
import { slugForVod } from "@/lib/api/slugs";
import { itemKey } from "@/lib/access/rules";
import { itemsOnSale } from "@/lib/access/service";
import { pillarColumns, pillarsOf } from "@/lib/pillars";
import { HLS_VARIANT_SUFFIXES, type RungSuffix } from "@/lib/video/rungs";
import { emit } from "@/lib/sse/bus";
import {
  FINALIZE_TIMEOUT_MS,
  MIN_REPLAY_MS,
  recordDecision,
  recordingStoragePrefix,
  replayTitleFor,
} from "./policy";
import type { RungStats } from "./playlist";

/**
 * The recordings model (owner, 22 December 2026). The only writer of `stream_recordings` and
 * `stream_recording_segments`, and the only code that turns a recording into a replay VOD.
 *
 * The recorder process asks `recorderPlan()` what to record, reports segments through `recordSegments()`, the
 * thumbnail through `setRecordingThumbnail()`, and the end through `finalizeRecording()`. Players read through
 * `dvrFor()`, `rungStatsFor()` and `rungSegmentsFor()`.
 */

type Recording = typeof schema.streamRecordings.$inferSelect;

export interface PlanRung {
  /** The next `seq` to write for this rung. */
  nextSeq: number;
  /** nginx's fragment number of the last segment recorded, or null when none yet. */
  lastSourceNumber: number | null;
  /** When the last segment recorded started, ISO, or null. The recorder decides "new" by time. */
  lastStartedAt: string | null;
}

export interface PlanRecording {
  id: string;
  streamId: string;
  status: "recording" | "finalizing";
  sessionStartedAt: string;
  /** When the broadcast was seen ending, ISO; null while it runs. Nothing that started later belongs here. */
  endedAt: string | null;
  storagePrefix: string;
  hasThumbnail: boolean;
  /** Segments are stored unreadable to the public (a paid broadcast). */
  private: boolean;
  rungs: Record<string, PlanRung>;
}

export interface RecorderPlan {
  /** Every rung suffix the recorder should look for, from lib/video/rungs.ts. */
  rungs: readonly string[];
  recordings: PlanRecording[];
}

function newRecordingId(streamId: string, sessionStartedAt: string): string {
  // Derived, not random: two app containers answering the plan at the same moment produce the same id, and the
  // unique index on (stream_id, session_started_at) keeps exactly one.
  return "rec_" + createHash("sha256").update(`${streamId}|${sessionStartedAt}`).digest("hex").slice(0, 20);
}

/**
 * What the recorder should do now. Opens a recording for every live, recordable broadcast that has none, moves
 * recordings whose broadcast is over to `finalizing`, and finishes any the recorder has not answered for in
 * FINALIZE_TIMEOUT_MS.
 */
export async function recorderPlan(now = new Date()): Promise<RecorderPlan> {
  const nowIso = now.toISOString();

  const live = await db
    .select({
      id: schema.streams.id,
      startedAt: schema.streams.startedAt,
      ingestKind: schema.streams.ingestKind,
      isMainChannel: schema.streams.isMainChannel,
      replaysEnabled: schema.streams.replaysEnabled,
      deletedAt: schema.streams.deletedAt,
    })
    .from(schema.streams)
    .where(and(eq(schema.streams.isLive, true), isNull(schema.streams.deletedAt)));

  const wanted = new Map<string, string>(); // streamId -> session start
  for (const s of live) {
    if (!s.startedAt) continue;
    if (!recordDecision(s).record) continue;
    wanted.set(s.id, s.startedAt);
  }

  if (wanted.size > 0) {
    // A broadcast of a channel that is on sale is stored closed from its first segment.
    const onSale = await itemsOnSale();
    await db
      .insert(schema.streamRecordings)
      .values(
        [...wanted].map(([streamId, sessionStartedAt]) => {
          const id = newRecordingId(streamId, sessionStartedAt);
          const privateSegments = onSale.has(itemKey("stream", streamId));
          return { id, streamId, sessionStartedAt, privateSegments, storagePrefix: recordingStoragePrefix(id) };
        }),
      )
      .onConflictDoNothing();
  }

  const open = await db
    .select()
    .from(schema.streamRecordings)
    .where(inArray(schema.streamRecordings.status, ["recording", "finalizing"]));

  // A recording whose broadcast is no longer the one on air: the stream ended, a new broadcast began, replays were
  // switched off, or it became the main channel. What was recorded is kept and finished.
  const ending = open.filter(
    (r) => r.status === "recording" && wanted.get(r.streamId) !== r.sessionStartedAt,
  );
  for (const r of ending) {
    // When the channel is already on air again, the old broadcast ended no later than the new one began, so its
    // recording can never take the new broadcast's first segments.
    const next = wanted.get(r.streamId);
    const endedAt = next && next < nowIso && next > r.sessionStartedAt ? next : nowIso;
    await db
      .update(schema.streamRecordings)
      .set({ status: "finalizing", endedAt, updatedAt: nowIso })
      .where(and(eq(schema.streamRecordings.id, r.id), eq(schema.streamRecordings.status, "recording")));
    r.status = "finalizing";
    r.endedAt = endedAt;
  }

  // The recorder is the one that knows every segment has been sent, so it normally finishes a recording. When it
  // is down, the app finishes with what arrived rather than leaving a replay missing forever.
  const stale = open.filter(
    (r) =>
      r.status === "finalizing" &&
      now.getTime() - new Date(r.endedAt ?? r.updatedAt).getTime() > FINALIZE_TIMEOUT_MS,
  );
  for (const r of stale) {
    // One recording that cannot be finished must never stop the plan for every other channel.
    await finalizeRecording(r.id, "timeout").catch((err: unknown) =>
      console.error(`[recordings] could not finish ${r.id}:`, err instanceof Error ? err.message : err),
    );
  }
  const staleIds = new Set(stale.map((r) => r.id));
  const active = open.filter((r) => !staleIds.has(r.id));

  const resume = await resumePoints(active.map((r) => r.id));
  return {
    rungs: HLS_VARIANT_SUFFIXES,
    recordings: active.map((r) => ({
      id: r.id,
      streamId: r.streamId,
      status: r.status as "recording" | "finalizing",
      sessionStartedAt: r.sessionStartedAt,
      endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
      storagePrefix: r.storagePrefix,
      hasThumbnail: Boolean(r.thumbnailKey),
      private: r.privateSegments,
      rungs: resume.get(r.id) ?? {},
    })),
  };
}

async function resumePoints(ids: string[]): Promise<Map<string, Record<string, PlanRung>>> {
  const out = new Map<string, Record<string, PlanRung>>();
  if (ids.length === 0) return out;
  const rows = await db
    .selectDistinctOn(
      [schema.streamRecordingSegments.recordingId, schema.streamRecordingSegments.rung],
      {
        recordingId: schema.streamRecordingSegments.recordingId,
        rung: schema.streamRecordingSegments.rung,
        seq: schema.streamRecordingSegments.seq,
        sourceNumber: schema.streamRecordingSegments.sourceNumber,
        programDateTime: schema.streamRecordingSegments.programDateTime,
      },
    )
    .from(schema.streamRecordingSegments)
    .where(inArray(schema.streamRecordingSegments.recordingId, ids))
    .orderBy(
      schema.streamRecordingSegments.recordingId,
      schema.streamRecordingSegments.rung,
      sql`${schema.streamRecordingSegments.seq} DESC`,
    );
  for (const row of rows) {
    const m = out.get(row.recordingId) ?? {};
    m[row.rung] = { nextSeq: row.seq + 1, lastSourceNumber: row.sourceNumber, lastStartedAt: row.programDateTime };
    out.set(row.recordingId, m);
  }
  return out;
}

export interface IncomingSegment {
  rung: string;
  seq: number;
  sourceName: string;
  sourceNumber: number;
  durationMs: number;
  bytes: number;
  discontinuity: boolean;
  programDateTime: string | null;
  storageKey: string;
}

export type SegmentsResult =
  | { ok: true; accepted: number }
  | { ok: false; code: "recording_not_found" | "recording_closed" | "bad_segment"; message: string };

/**
 * Store segments the recorder has already copied to storage. Idempotent: a retried batch inserts nothing twice.
 * Every key must sit under the recording's own folder and rung, so a confused or hostile caller cannot point a
 * replay at somebody else's files.
 */
export async function recordSegments(recordingId: string, segments: IncomingSegment[]): Promise<SegmentsResult> {
  const rec = await getRecording(recordingId);
  if (!rec) return { ok: false, code: "recording_not_found", message: "No such recording" };
  if (rec.status !== "recording" && rec.status !== "finalizing") {
    return { ok: false, code: "recording_closed", message: "This recording is already finished" };
  }
  for (const s of segments) {
    if (!(HLS_VARIANT_SUFFIXES as readonly string[]).includes(s.rung)) {
      return { ok: false, code: "bad_segment", message: `Unknown rung ${s.rung}` };
    }
    if (!s.storageKey.startsWith(`${rec.storagePrefix}/${s.rung}/`) || s.storageKey.includes("..")) {
      return { ok: false, code: "bad_segment", message: "Segment stored outside its recording" };
    }
  }
  if (segments.length === 0) return { ok: true, accepted: 0 };

  await db
    .insert(schema.streamRecordingSegments)
    .values(segments.map((s) => ({ recordingId, ...s })))
    .onConflictDoNothing();
  const added = segments.reduce((n, s) => n + s.bytes, 0);
  await db
    .update(schema.streamRecordings)
    .set({ updatedAt: new Date().toISOString(), bytes: sql`${schema.streamRecordings.bytes} + ${added}` })
    .where(eq(schema.streamRecordings.id, recordingId));
  return { ok: true, accepted: segments.length };
}

export async function setRecordingThumbnail(
  recordingId: string,
  storageKey: string,
): Promise<{ ok: true } | { ok: false; code: "recording_not_found" | "bad_key" }> {
  const rec = await getRecording(recordingId);
  if (!rec) return { ok: false, code: "recording_not_found" };
  if (storageKey !== `${rec.storagePrefix}/thumb.jpg`) return { ok: false, code: "bad_key" };
  await db
    .update(schema.streamRecordings)
    .set({ thumbnailKey: storageKey, updatedAt: new Date().toISOString() })
    .where(eq(schema.streamRecordings.id, recordingId));
  // A replay that already exists without a picture gets this one.
  if (rec.vodId) {
    await db
      .update(schema.vods)
      .set({ thumbnailUrl: storage.url(storageKey) })
      .where(and(eq(schema.vods.id, rec.vodId), eq(schema.vods.thumbnailUrl, "")));
  }
  return { ok: true };
}

export async function getRecording(id: string): Promise<Recording | null> {
  const rows = await db.select().from(schema.streamRecordings).where(eq(schema.streamRecordings.id, id)).limit(1);
  return rows[0] ?? null;
}

/** Per-rung totals, for the master playlist and the recording's length. */
export async function rungStatsFor(recordingId: string): Promise<RungStats[]> {
  const t = schema.streamRecordingSegments;
  const rows = await db
    .select({
      rung: t.rung,
      segments: sql<number>`count(*)::int`,
      durationMs: sql<number>`coalesce(sum(${t.durationMs}), 0)::bigint`,
      bytes: sql<number>`coalesce(sum(${t.bytes}), 0)::bigint`,
      // A segment under half a second says little about the rung's real rate and spikes the peak.
      peakBps: sql<number>`coalesce(max(case when ${t.durationMs} >= 500 then (${t.bytes}::bigint * 8000) / ${t.durationMs} end), 0)::bigint`,
    })
    .from(t)
    .where(eq(t.recordingId, recordingId))
    .groupBy(t.rung);
  return rows.map((r) => ({
    rung: r.rung,
    segments: Number(r.segments),
    durationMs: Number(r.durationMs),
    bytes: Number(r.bytes),
    peakBps: Number(r.peakBps),
  }));
}

export async function rungSegmentsFor(recordingId: string, rung: RungSuffix) {
  const t = schema.streamRecordingSegments;
  return db
    .select({
      seq: t.seq,
      durationMs: t.durationMs,
      discontinuity: t.discontinuity,
      programDateTime: t.programDateTime,
      storageKey: t.storageKey,
    })
    .from(t)
    .where(and(eq(t.recordingId, recordingId), eq(t.rung, rung)))
    .orderBy(asc(t.seq));
}

/**
 * Store this recording's segments unreadable to the public, from now on and for those already there. The flag goes
 * first, so the recorder uploads the next ones closed while the earlier ones are being closed.
 */
export async function setRecordingPrivate(recordingId: string): Promise<void> {
  const rec = await getRecording(recordingId);
  if (!rec) return;
  await db
    .update(schema.streamRecordings)
    .set({ privateSegments: true })
    .where(eq(schema.streamRecordings.id, recordingId));
  if (!usingSpaces) return;
  const rows = await db
    .select({ key: schema.streamRecordingSegments.storageKey })
    .from(schema.streamRecordingSegments)
    .where(eq(schema.streamRecordingSegments.recordingId, recordingId));
  for (let i = 0; i < rows.length; i += 8) {
    await Promise.all(rows.slice(i, i + 8).map((r) => makePrivate(r.key)));
  }
}

/**
 * Store a recording publicly again, once nothing about it is sold. The files are reopened before the flag is
 * cleared, so a playlist never names a file that still refuses the public.
 */
export async function setRecordingPublic(recordingId: string): Promise<void> {
  if (usingSpaces) {
    const rows = await db
      .select({ key: schema.streamRecordingSegments.storageKey })
      .from(schema.streamRecordingSegments)
      .where(eq(schema.streamRecordingSegments.recordingId, recordingId));
    for (let i = 0; i < rows.length; i += 8) {
      await Promise.all(rows.slice(i, i + 8).map((r) => reopen(r.key)));
    }
  }
  await db
    .update(schema.streamRecordings)
    .set({ privateSegments: false })
    .where(eq(schema.streamRecordings.id, recordingId));
}

/** The longest rung's length: what the viewer experiences as the recording's duration. */
export function recordingDurationMs(stats: readonly RungStats[]): number {
  return stats.reduce((m, s) => Math.max(m, s.durationMs), 0);
}

/**
 * Whether a recording may be played at all. A recording becomes unplayable when it was discarded, or when its
 * replay was deleted from the Library: deleting the video must stop it playing, not only hide it from lists.
 */
export async function playableRecording(id: string): Promise<Recording | null> {
  const rec = await getRecording(id);
  if (!rec || rec.status === "discarded") return null;
  if (rec.vodId) {
    const vod = (
      await db
        .select({ deletedAt: schema.vods.deletedAt })
        .from(schema.vods)
        .where(eq(schema.vods.id, rec.vodId))
        .limit(1)
    )[0];
    if (!vod || vod.deletedAt) return null;
  }
  return rec;
}

/** Where the replay master lives on this site. Stored on the VOD row; the playback layer adds origin and ticket. */
export function replayMasterPath(recordingId: string): string {
  return `/api/replays/${recordingId}/master.m3u8`;
}

/** The replay id inside a stored VOD path, or null when the path is not one of ours. */
export function recordingIdFromPath(hlsPath: string | null | undefined): string | null {
  const m = /^\/api\/replays\/(rec_[a-f0-9]{20})\/master\.m3u8$/.exec(hlsPath ?? "");
  return m ? m[1]! : null;
}

export type FinalizeResult =
  | { status: "ready"; vodId: string }
  | { status: "discarded"; note: string }
  | { status: "not_found" };

/**
 * Finish a recording: total it up, and either publish the replay or discard it. Idempotent: a recording that is
 * already finished returns what it became, and the VOD id is derived from the recording, so two containers
 * finishing the same recording write one video.
 */
export async function finalizeRecording(
  recordingId: string,
  by: "recorder" | "timeout",
): Promise<FinalizeResult> {
  const rec = await getRecording(recordingId);
  if (!rec) return { status: "not_found" };
  if (rec.status === "ready" && rec.vodId) return { status: "ready", vodId: rec.vodId };
  if (rec.status === "discarded") return { status: "discarded", note: rec.note ?? "" };

  const nowIso = new Date().toISOString();
  const stats = await rungStatsFor(recordingId);
  const durationMs = recordingDurationMs(stats);
  const bytes = stats.reduce((n, s) => n + s.bytes, 0);
  const late = by === "timeout" ? " The recorder did not finish it, so it was closed with what had arrived." : "";

  if (durationMs < MIN_REPLAY_MS) {
    const note = (durationMs === 0 ? "Nothing was recorded." : "Shorter than 30 seconds, so no replay was made.") + late;
    await db
      .update(schema.streamRecordings)
      .set({ status: "discarded", durationMs, bytes, note, finalizedAt: nowIso, updatedAt: nowIso, endedAt: rec.endedAt ?? nowIso })
      .where(eq(schema.streamRecordings.id, recordingId));
    return { status: "discarded", note };
  }

  const stream = (
    await db.select().from(schema.streams).where(eq(schema.streams.id, rec.streamId)).limit(1)
  )[0];
  const vodId = "vod_" + recordingId.slice(4, 20);
  const title = replayTitleFor(stream?.title ?? "Broadcast", rec.sessionStartedAt);
  const thumbnailUrl = rec.thumbnailKey
    ? storage.url(rec.thumbnailKey)
    : stream?.thumbnailUrl || stream?.posterUrl || "";

  await db
    .insert(schema.vods)
    .values({
      id: vodId,
      streamId: rec.streamId,
      channelId: stream?.channelId ?? null,
      recordingId,
      title,
      slug: await slugForVod(title),
      description: stream?.description ?? "",
      gameId: stream?.gameId ?? null,
      durationSec: Math.round(durationMs / 1000),
      hlsPath: replayMasterPath(recordingId),
      mp4Path: "",
      thumbnailUrl,
      publishedAt: rec.sessionStartedAt,
      chapters: [],
      viewCount: 0,
      likeCount: 0,
      isPremium: stream?.isPremium ?? false,
      ...pillarColumns(stream ? pillarsOf(stream) : []),
      maturityRating: stream?.maturityRating ?? "teen",
      contentTags: stream?.contentTags ?? [],
    })
    .onConflictDoNothing();

  await db
    .update(schema.streamRecordings)
    .set({
      status: "ready",
      vodId,
      durationMs,
      bytes,
      note: late ? late.trim() : null,
      finalizedAt: nowIso,
      updatedAt: nowIso,
      endedAt: rec.endedAt ?? nowIso,
    })
    .where(eq(schema.streamRecordings.id, recordingId));

  emit(`stream:${rec.streamId}:replay`, { vodId });
  return { status: "ready", vodId };
}

export interface DvrInfo {
  recordingId: string;
  /** When the recording's first segment began, ISO. */
  startedAt: string;
  durationMs: number;
}

/**
 * What a live player needs to offer rewind: the open recording of the broadcast on air now, once it has at least
 * one segment. Null when the stream is not live, is not recorded (the 24/7 channel), or nothing has arrived yet.
 */
export async function dvrFor(streamId: string): Promise<DvrInfo | null> {
  const stream = (
    await db
      .select({ isLive: schema.streams.isLive, startedAt: schema.streams.startedAt, deletedAt: schema.streams.deletedAt })
      .from(schema.streams)
      .where(eq(schema.streams.id, streamId))
      .limit(1)
  )[0];
  if (!stream || !stream.isLive || !stream.startedAt || stream.deletedAt) return null;
  const rec = (
    await db
      .select()
      .from(schema.streamRecordings)
      .where(
        and(
          eq(schema.streamRecordings.streamId, streamId),
          eq(schema.streamRecordings.sessionStartedAt, stream.startedAt),
          eq(schema.streamRecordings.status, "recording"),
        ),
      )
      .limit(1)
  )[0];
  if (!rec) return null;
  const stats = await rungStatsFor(rec.id);
  const durationMs = recordingDurationMs(stats);
  if (durationMs <= 0) return null;
  const first = (
    await db
      .select({ pdt: schema.streamRecordingSegments.programDateTime })
      .from(schema.streamRecordingSegments)
      .where(eq(schema.streamRecordingSegments.recordingId, rec.id))
      .orderBy(asc(schema.streamRecordingSegments.seq))
      .limit(1)
  )[0];
  return { recordingId: rec.id, startedAt: first?.pdt ?? rec.startedAt, durationMs };
}
