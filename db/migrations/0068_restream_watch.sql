CREATE TABLE IF NOT EXISTS "restream_activity" (
	"key" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"ip_hash" text NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"asn" integer,
	"as_org" text,
	"country" text,
	"first_seen_at" text NOT NULL,
	"run_started_at" text NOT NULL,
	"last_seen_at" text NOT NULL,
	"player_beats" integer DEFAULT 0 NOT NULL,
	"master_requests" integer DEFAULT 0 NOT NULL,
	"segment_requests" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "restream_activity_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_activity_user_idx" ON "restream_activity" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_activity_ip_idx" ON "restream_activity" ("ip_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_activity_seen_idx" ON "restream_activity" ("last_seen_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_flags" (
	"subject" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"score" integer NOT NULL,
	"reasons" jsonb NOT NULL,
	"detail" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"first_seen_at" text NOT NULL,
	"last_seen_at" text NOT NULL,
	"alerted_at" text,
	CONSTRAINT "restream_flags_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_flags_status_idx" ON "restream_flags" ("status","last_seen_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_watches" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"target_id" text NOT NULL,
	"label" text NOT NULL,
	"starts_at" text,
	"ends_at" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_keywords" (
	"id" text PRIMARY KEY NOT NULL,
	"term" text NOT NULL,
	"kind" text NOT NULL,
	"last_searched_at" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "restream_keywords_term_uq" ON "restream_keywords" ("term");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_suspects" (
	"id" text PRIMARY KEY NOT NULL,
	"platform" text NOT NULL,
	"external_id" text NOT NULL,
	"url" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"channel_name" text DEFAULT '' NOT NULL,
	"found_by" text DEFAULT '' NOT NULL,
	"score" real,
	"their_image" text,
	"our_image" text,
	"our_frame_at" text,
	"status" text DEFAULT 'open' NOT NULL,
	"first_seen_at" text NOT NULL,
	"last_seen_at" text NOT NULL,
	"alerted_at" text,
	"decided_by" text,
	"decided_at" text,
	CONSTRAINT "restream_suspects_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "user"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "restream_suspects_external_uq" ON "restream_suspects" ("platform","external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_suspects_status_idx" ON "restream_suspects" ("status","last_seen_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_frames" (
	"id" text PRIMARY KEY NOT NULL,
	"stream_id" text NOT NULL,
	"captured_at" text NOT NULL,
	"gray" text NOT NULL,
	"preview" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "restream_frames_captured_idx" ON "restream_frames" ("captured_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "restream_state" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" text NOT NULL
);
