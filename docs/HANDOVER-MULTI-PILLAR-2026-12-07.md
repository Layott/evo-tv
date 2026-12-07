# Multiple pillars per programme, 7 December 2026

Owner, 7 December 2026: "a pillar can be multiple of them simultaneously? that should be an option",
applied everywhere pillar exists: streams, shows, schedule slots, VODs, clips, channels, site filters.

## The model
- `lib/pillars.ts` is the only owner of the pillar names, labels, parsing and the two columns.
  Writes go through `pillarColumns()` / `pillarColumnsFor()` / `pillarUpdateFor()`; reads through
  `pillarsOf()`; filters through `hasPillar()` (in memory) and `pillarFilter()` in `lib/pillars-sql.ts`
  (Postgres `@>`, so a programme under two pillars appears under both filters).
- New column `pillars text[] NOT NULL DEFAULT '{}'` on streams, vods, clips, shows, epg_slots, channels
  (migration `0054_multi_pillar.sql`, backfilled from `pillar`). The old `pillar` column stays and is
  written as the first chosen pillar, so the shipped Android/iOS app keeps working.
- A schedule slot copies its show's `pillars` (and `pillar`) on create, on re-point and when the show's
  pillars change (same path that already synced the title).

## Open
- Migration not run against any database. Run it before this code deploys (the code selects `pillars`).
- `db:generate` cannot be used for this: `db/migrations/meta` snapshots stop at 0010 and drizzle-kit
  stops at a rename prompt. 0054 is hand written like 0011 to 0053, with a journal entry.
- `app/api/admin/db/sync-migrations/route.ts` (legacy ensure-columns endpoint) was not extended.
- Channels have no write path for pillar in this repo; the column and backfill exist, nothing sets it.
- Not walked in Chrome: no database to run the app against in this worktree.

## Native app needs (out of scope here)
Read `pillars` (array) beside `pillar`; show every pillar of a programme ("Esports · Lifestyle");
filter by contains rather than equality; send `pillars` on writes when the app writes any.
