import { pgTable, text, integer, bigint, boolean, index, uniqueIndex, primaryKey, timestamp } from "drizzle-orm/pg-core";

/**
 * Stream replays (owner, 22 December 2026: "get vods like youtube ... replay the stream").
 *
 * One row per broadcast of one channel: from the moment the streams row goes live to the moment it stops being
 * live. A reconnect inside the stream's reconnect window is the same broadcast, because the streams row stays live
 * through it.
 *
 * Nothing is re-encoded. The recorder (deploy/restream/recorder.mjs) copies the HLS segments nginx already writes
 * to storage as they appear and reports them here; playlists are built from these rows. The same rows serve live
 * rewind while the broadcast runs and the replay once it has ended.
 *
 * Owned by lib/recordings/. Nothing else writes these tables.
 */
export const streamRecordings = pgTable(
  "stream_recordings",
  {
    id: text("id").primaryKey(),
    streamId: text("stream_id").notNull(),
    /**
     * `streams.started_at` of the broadcast this recording belongs to. With `stream_id` it is the broadcast's
     * identity, unique, so two pollers can never open two recordings for one broadcast.
     */
    sessionStartedAt: text("session_started_at").notNull(),
    /** recording, finalizing, ready (a replay VOD exists) or discarded (too short, or nothing arrived). */
    status: text("status", { enum: ["recording", "finalizing", "ready", "discarded"] })
      .notNull()
      .default("recording"),
    /** Storage folder for this recording's files, relative to the storage root. Decided by the app. */
    storagePrefix: text("storage_prefix").notNull(),
    /** Storage key of the frame grabbed for the thumbnail, or null until one has been taken. */
    thumbnailKey: text("thumbnail_key"),
    /** The replay, once it exists. */
    vodId: text("vod_id"),
    durationMs: integer("duration_ms").notNull().default(0),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
    /** Segments stored unreadable to the public: a paid broadcast (lib/access). Playback goes through the gate. */
    privateSegments: boolean("private_segments").notNull().default(false),
    /** Why it was discarded, or the last error, in plain words for the admin screen. */
    note: text("note"),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    /** When the plan first saw the stream off air. */
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "string" }),
    finalizedAt: timestamp("finalized_at", { withTimezone: true, mode: "string" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("stream_recordings_session_uq").on(t.streamId, t.sessionStartedAt),
    index("stream_recordings_status_idx").on(t.status),
    index("stream_recordings_stream_idx").on(t.streamId, t.startedAt),
  ],
);

/**
 * One HLS segment of one rung of one recording. `seq` counts from 0 per rung, in the order the segments aired.
 */
export const streamRecordingSegments = pgTable(
  "stream_recording_segments",
  {
    recordingId: text("recording_id")
      .notNull()
      .references(() => streamRecordings.id, { onDelete: "cascade" }),
    /** Rung suffix from lib/video/rungs.ts: _low, _mid, _hi, _fhd. */
    rung: text("rung").notNull(),
    seq: integer("seq").notNull(),
    /** The file name nginx gave it (`<stream>_low-123.ts`), so a restarted recorder knows where it stopped. */
    sourceName: text("source_name").notNull(),
    /** nginx's own fragment number, parsed from the name. Used to notice segments that were never copied. */
    sourceNumber: integer("source_number").notNull(),
    durationMs: integer("duration_ms").notNull(),
    bytes: integer("bytes").notNull(),
    /** A break in the timeline before this segment: the encoder reconnected, or segments were lost. */
    discontinuity: boolean("discontinuity").notNull().default(false),
    /** Wall clock time the segment started, ISO. Lets a player line the rungs up when it switches quality. */
    programDateTime: text("program_date_time"),
    storageKey: text("storage_key").notNull(),
  },
  (t) => [primaryKey({ columns: [t.recordingId, t.rung, t.seq] })],
);
