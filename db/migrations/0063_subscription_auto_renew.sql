-- Premium renews automatically (owner, 22 December 2026). Idempotent: safe to run twice.
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "auto_renew" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "provider_subscription_code" text;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "provider_email_token_enc" text;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "provider_customer_code" text;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN IF NOT EXISTS "next_charge_at" text;
