-- Discount codes for shop orders (owner, 22 December 2026). Plan subscriptions
-- are not discounted: Paystack plan amounts are fixed.
-- Idempotent: safe to run twice, and safe on top of `drizzle-kit push`.
CREATE TABLE IF NOT EXISTS "discount_codes" (
  "id" text PRIMARY KEY NOT NULL,
  "code" text NOT NULL,
  "kind" text NOT NULL,
  "value" integer NOT NULL,
  "min_order_ngn" integer,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "max_uses" integer,
  "max_uses_per_user" integer,
  "active" boolean NOT NULL DEFAULT true,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "discount_codes_kind_ck" CHECK ("kind" in ('percent', 'fixed')),
  CONSTRAINT "discount_codes_value_ck" CHECK ("value" > 0 and ("kind" <> 'percent' or "value" <= 99))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discount_codes_code_uq" ON "discount_codes" (upper("code"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "discount_redemptions" (
  "id" text PRIMARY KEY NOT NULL,
  "code_id" text NOT NULL REFERENCES "discount_codes"("id"),
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "order_id" text NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "amount_off_ngn" integer NOT NULL,
  "over_limit" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "discount_redemptions" ADD COLUMN IF NOT EXISTS "over_limit" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "discount_redemptions_code_order_uq" ON "discount_redemptions" ("code_id", "order_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discount_redemptions_order_idx" ON "discount_redemptions" ("order_id");
