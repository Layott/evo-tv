-- Stream replays and live rewind (owner, 22 December 2026: "get vods like youtube ... replay the stream").
--
-- A recording is one broadcast of one channel. The recorder copies the HLS segments nginx writes and reports them
-- here; playlists for live rewind and for the replay are built from these rows. Nothing is re-encoded.
-- Idempotent: safe to run twice, and safe on top of `drizzle-kit push`.
ALTER TABLE "streams" ADD COLUMN IF NOT EXISTS "replays_enabled" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "vods" ADD COLUMN IF NOT EXISTS "recording_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vods_stream_idx" ON "vods" ("stream_id", "published_at");
--> statement-breakpoint
-- A video or clip with no pillar is unfiled, as the schema has said since 0045 made the same change on streams,
-- shows and the guide. These two were missed, so saving one with no pillar failed with a 500, and the replay of
-- any channel with no pillar would have failed the same way (found 22 December 2026).
ALTER TABLE "vods" ALTER COLUMN "pillar" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "vods" ALTER COLUMN "pillar" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "clips" ALTER COLUMN "pillar" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "clips" ALTER COLUMN "pillar" DROP DEFAULT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stream_recordings" (
  "id" text PRIMARY KEY NOT NULL,
  "stream_id" text NOT NULL,
  "session_started_at" text NOT NULL,
  "status" text NOT NULL DEFAULT 'recording',
  "storage_prefix" text NOT NULL,
  "thumbnail_key" text,
  "vod_id" text,
  "duration_ms" integer NOT NULL DEFAULT 0,
  "bytes" bigint NOT NULL DEFAULT 0,
  "note" text,
  "started_at" timestamp with time zone NOT NULL DEFAULT now(),
  "ended_at" timestamp with time zone,
  "finalized_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stream_recordings_session_uq" ON "stream_recordings" ("stream_id", "session_started_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stream_recordings_status_idx" ON "stream_recordings" ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stream_recordings_stream_idx" ON "stream_recordings" ("stream_id", "started_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stream_recording_segments" (
  "recording_id" text NOT NULL REFERENCES "stream_recordings"("id") ON DELETE CASCADE,
  "rung" text NOT NULL,
  "seq" integer NOT NULL,
  "source_name" text NOT NULL,
  "source_number" integer NOT NULL,
  "duration_ms" integer NOT NULL,
  "bytes" integer NOT NULL,
  "discontinuity" boolean NOT NULL DEFAULT false,
  "program_date_time" text,
  "storage_key" text NOT NULL,
  PRIMARY KEY ("recording_id", "rung", "seq")
);
