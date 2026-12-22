-- A role granted to an email address that has no account yet (owner, 22 December 2026).
--
-- One open invitation per address. Only a hash of the emailed token is stored.
-- Idempotent: safe to run twice, and safe on top of `drizzle-kit push`.
CREATE TABLE IF NOT EXISTS "role_invitations" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "role" text NOT NULL,
  "invited_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "token_hash" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "expires_at" timestamp with time zone NOT NULL,
  "accepted_at" timestamp with time zone,
  "accepted_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "role_invitations_open_email_uq" ON "role_invitations" ("email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_invitations_token_idx" ON "role_invitations" ("token_hash");
