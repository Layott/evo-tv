-- A programme can sit under more than one pillar (owner, 7 December 2026:
-- "a pillar can be multiple of them simultaneously"). `pillars` holds the whole
-- list; an empty list means unfiled. The old `pillar` column stays and is
-- written as the first chosen pillar, because the shipped Android and iOS builds
-- read `pillar` and know nothing of the list.
--
-- Every row that has a pillar today gets a one item list, so nothing moves
-- between filters when this runs. (drizzle-kit generate cannot produce this:
-- the snapshot folder stops at 0010 and the chain since is hand written, so it
-- stops at a rename prompt for tables that never changed.)
ALTER TABLE "streams" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "streams" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
ALTER TABLE "vods" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "vods" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
ALTER TABLE "clips" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "clips" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
ALTER TABLE "shows" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "shows" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
ALTER TABLE "epg_slots" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "epg_slots" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
ALTER TABLE "channels" ADD COLUMN IF NOT EXISTS "pillars" text[] NOT NULL DEFAULT '{}';
UPDATE "channels" SET "pillars" = ARRAY["pillar"] WHERE "pillar" IS NOT NULL AND "pillars" = '{}';
