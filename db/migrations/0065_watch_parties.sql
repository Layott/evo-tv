-- Watch parties (owner, 22 December 2026). Idempotent: safe to run twice.
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "token" text;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "target_type" text;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "target_id" text;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "playing" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "position_sec" double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "state_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "state_seq" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN IF NOT EXISTS "host_seen_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "party_members" ADD COLUMN IF NOT EXISTS "removed_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "parties_token_uq" ON "parties" ("token");
--> statement-breakpoint
-- Rows from the unbuilt screens have no address and cannot be opened.
UPDATE "parties" SET "ended_at" = now() WHERE "token" IS NULL AND "ended_at" IS NULL;
