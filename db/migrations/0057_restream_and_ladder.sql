-- Restream destinations and the server-side quality ladder (7 December 2026).
--
-- A stream can be forwarded to Twitch, YouTube, Kick, TikTok or any RTMP server,
-- and can ask the server to make its quality rungs from one input instead of the
-- office sending four. Idempotent: safe to run twice.
ALTER TABLE "streams" ADD COLUMN IF NOT EXISTS "server_ladder_enabled" boolean NOT NULL DEFAULT false;
ALTER TABLE "streams" ADD COLUMN IF NOT EXISTS "server_ladder_rungs" text[] NOT NULL DEFAULT ARRAY['_low','_mid','_hi','_fhd']::text[];

CREATE TABLE IF NOT EXISTS "stream_destinations" (
  "id" text PRIMARY KEY NOT NULL,
  "stream_id" text NOT NULL REFERENCES "streams"("id") ON DELETE CASCADE,
  "platform" text NOT NULL,
  "label" text NOT NULL DEFAULT '',
  "ingest_url" text NOT NULL,
  -- AES-256-GCM, v1:iv:tag:ciphertext. Never selected into a response.
  "stream_key_enc" text NOT NULL,
  "key_last4" text NOT NULL DEFAULT '',
  "enabled" boolean NOT NULL DEFAULT true,
  "last_status" text NOT NULL DEFAULT 'idle',
  "last_error" text,
  "last_started_at" text,
  "last_status_at" text,
  "created_at" text NOT NULL,
  "updated_at" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "stream_destinations_stream_idx" ON "stream_destinations" ("stream_id");

-- Last poll of the relay and the transcoder, so the dashboard can say whether
-- the transcode service is running before it lets an admin switch a stream to it.
CREATE TABLE IF NOT EXISTS "restream_agents" (
  "name" text PRIMARY KEY NOT NULL,
  "last_seen_at" text NOT NULL
);
