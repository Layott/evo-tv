-- Playout publishing API (8 December 2026).
--
-- Playout keys let a program outside the website (the OBS plugin, or anything
-- that follows docs/PLAYOUT-API.md) publish a channel's real schedule and its
-- now-airing state. Only the SHA-256 of a key is stored. The published schedule
-- is kept per channel and replaced window by window. Idempotent: safe to run twice.
CREATE TABLE IF NOT EXISTS "playout_keys" (
  "id" text PRIMARY KEY NOT NULL,
  "label" text NOT NULL,
  "key_prefix" text NOT NULL,
  "key_hash" text NOT NULL,
  "stream_id" text NOT NULL,
  "scopes" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "created_by" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_used_at" timestamp with time zone,
  "last_used_ip" text,
  "revoked_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "playout_keys_prefix_idx" ON "playout_keys" ("key_prefix");
CREATE INDEX IF NOT EXISTS "playout_keys_stream_idx" ON "playout_keys" ("stream_id");

CREATE TABLE IF NOT EXISTS "playout_schedule_items" (
  "stream_id" text NOT NULL,
  "item_id" text NOT NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "title" text NOT NULL,
  "subtitle" text NOT NULL DEFAULT '',
  "kind" text NOT NULL,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deleted_at" timestamp with time zone
);
-- Phase 2 groundwork: one row per programme, keyed by the publisher's stable item id. The newest
-- change wins per programme (updated_at); a programme dropped from a window is tombstoned
-- (deleted_at) rather than removed, so an older publisher can never resurrect it.
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone NOT NULL DEFAULT now();
ALTER TABLE "playout_schedule_items" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
DROP INDEX IF EXISTS "playout_schedule_items_pk";
CREATE UNIQUE INDEX IF NOT EXISTS "playout_schedule_items_pk" ON "playout_schedule_items" ("stream_id", "item_id");
CREATE INDEX IF NOT EXISTS "playout_schedule_items_range_idx" ON "playout_schedule_items" ("stream_id", "starts_at");

CREATE TABLE IF NOT EXISTS "playout_schedule_windows" (
  "id" text PRIMARY KEY NOT NULL,
  "stream_id" text NOT NULL,
  "from_at" timestamp with time zone NOT NULL,
  "to_at" timestamp with time zone NOT NULL,
  "item_count" integer NOT NULL DEFAULT 0,
  "key_id" text,
  "generator" text,
  "received_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "playout_schedule_windows_range_idx" ON "playout_schedule_windows" ("stream_id", "from_at", "to_at");
