-- Reviews and ratings on everything the site sells or shows (R90, owner, 22 December 2026).
--
-- One review per person per thing. Moderation hides a row (status 'hidden'); nothing is deleted by a moderator.
-- Idempotent: safe to run twice, and safe on top of `drizzle-kit push`.
CREATE TABLE IF NOT EXISTS "reviews" (
  "id" text PRIMARY KEY NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "rating" integer NOT NULL,
  "body" text NOT NULL DEFAULT '',
  "status" text NOT NULL DEFAULT 'visible',
  "hidden_reason" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "reviews_rating_range" CHECK ("rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reviews_target_user_uq" ON "reviews" ("target_type", "target_id", "user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reviews_target_status_idx" ON "reviews" ("target_type", "target_id", "status");
