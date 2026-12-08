-- Playout phase 2 (8 December 2026): the media library the streaming PC reports, and two-way schedule sync.
--
-- The library holds names and lengths only, never the video files. A file the PC stops listing is kept
-- (missing_at) so what an admin mapped to a show survives. The schedule table gains the fields a website
-- editor and the plugin both need, plus a monotonic change sequence that is the sync cursor.
-- Idempotent: safe to run twice, and safe on top of `drizzle-kit push`.
CREATE SEQUENCE IF NOT EXISTS "playout_change_seq" INCREMENT BY 1 MINVALUE 1 START WITH 1;

ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "file_id" text;
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "in_point_ms" integer NOT NULL DEFAULT 0;
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "out_point_ms" integer NOT NULL DEFAULT 0;
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "scene" text;
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "origin" text NOT NULL DEFAULT 'plugin';
-- Existing rows are numbered by the default, in no particular order, which is fine: the first sync reads everything.
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "change_seq" bigint NOT NULL DEFAULT nextval('playout_change_seq');
CREATE INDEX IF NOT EXISTS "playout_schedule_items_seq_idx" ON "playout_schedule_items" ("stream_id", "change_seq");

CREATE TABLE IF NOT EXISTS "playout_media_folders" (
  "stream_id" text NOT NULL,
  "folder_id" text NOT NULL,
  "label" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("stream_id", "folder_id")
);

CREATE TABLE IF NOT EXISTS "playout_media_files" (
  "stream_id" text NOT NULL,
  "file_id" text NOT NULL,
  "folder_id" text NOT NULL,
  "relative_path" text NOT NULL,
  "name" text NOT NULL,
  "duration_ms" integer NOT NULL DEFAULT 0,
  "size_bytes" bigint NOT NULL DEFAULT 0,
  "modified_at" timestamp with time zone,
  "missing_at" timestamp with time zone,
  "show_id" text,
  "season_id" text,
  "episode_id" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("stream_id", "file_id")
);
CREATE INDEX IF NOT EXISTS "playout_media_files_folder_idx" ON "playout_media_files" ("stream_id", "folder_id");
CREATE INDEX IF NOT EXISTS "playout_media_files_show_idx" ON "playout_media_files" ("show_id");

CREATE TABLE IF NOT EXISTS "playout_scenes" (
  "stream_id" text NOT NULL,
  "name" text NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("stream_id", "name")
);
