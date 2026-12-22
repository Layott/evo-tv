-- Pay per view (owner, 22 December 2026). Idempotent: safe to run twice.
CREATE TABLE IF NOT EXISTS "price_options" (
  "id" text PRIMARY KEY NOT NULL,
  "item_type" text NOT NULL,
  "item_id" text NOT NULL,
  "label" text NOT NULL,
  "price_ngn" integer NOT NULL,
  "access_days" integer,
  "includes_replay" boolean DEFAULT false NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" text NOT NULL,
  "updated_at" text NOT NULL,
  "removed_at" text,
  CONSTRAINT "price_options_price_ck" CHECK ("price_ngn" > 0),
  CONSTRAINT "price_options_days_ck" CHECK ("access_days" is null or "access_days" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "price_options_item_idx" ON "price_options" ("item_type", "item_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "paid_items" (
  "item_type" text NOT NULL,
  "item_id" text NOT NULL,
  "included_for" text DEFAULT 'none' NOT NULL,
  "updated_at" text NOT NULL,
  CONSTRAINT "paid_items_item_type_item_id_pk" PRIMARY KEY ("item_type", "item_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_purchases" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "item_type" text NOT NULL,
  "item_id" text NOT NULL,
  "option_id" text NOT NULL,
  "label" text NOT NULL,
  "price_ngn" integer NOT NULL,
  "access_days" integer,
  "includes_replay" boolean DEFAULT false NOT NULL,
  "reference" text NOT NULL,
  "provider" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "created_at" text NOT NULL,
  "paid_at" text,
  "expires_at" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_purchases_reference_uq" ON "item_purchases" ("reference");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_purchases_user_idx" ON "item_purchases" ("user_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_purchases_item_idx" ON "item_purchases" ("item_type", "item_id", "status");
--> statement-breakpoint
ALTER TABLE "stream_recordings" ADD COLUMN IF NOT EXISTS "private_segments" boolean DEFAULT false NOT NULL;
