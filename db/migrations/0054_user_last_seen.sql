-- Presence: when was this person last actually here.
--
-- "Last active" on the admin Users page was the newest login event, so a
-- person who signed in an hour ago and had been using the site since showed
-- "1h ago". Nothing recorded activity after sign-in.
--
-- `lib/auth/presence.ts` writes this column from `getSession()`, throttled to
-- one write per user per five minutes. Nullable: every account starts with no
-- record, and the page falls back to the last login event, then to "never".
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamp with time zone;
