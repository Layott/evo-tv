# Handover: playout publishing API, 8 December 2026

Asked by the owner (8 December 2026, in session): "how does the website get the EPG so it's in sync and can it work
with any website not only evotv? Let's set it to work with any website and then we can then connect it to evotv website
through API so only authorized persons can send to the website using it". Contract: docs/PLAYOUT-API.md (copied from
_tools/PLAYOUT-API-contract.md, unchanged).

## What changed

| Piece | Where |
|---|---|
| Tables `playout_keys`, `playout_schedule_items`, `playout_schedule_windows`, migration 0058 (hand written, idempotent, journal idx 58) | db/schema/playout.ts, db/migrations/0058_playout_keys_and_schedule.sql |
| Key format, hash, verify (pure) | lib/playout/key-format.ts |
| Key store (only writer of `playout_keys`) | lib/playout/keys.ts |
| One door: bearer auth, scope, rate limits | lib/playout/auth.ts, rate-limit.ts, envelope.ts |
| Body rules (pure) | lib/playout/validate.ts |
| Published schedule store, window replace in one transaction | lib/playout/schedule-store.ts |
| Guide rule (pure) and its fetcher | lib/playout/guide-resolve.ts, guide.ts |
| now-airing, shared with the old secret hook | lib/playout/now-airing.ts (the internal route now calls it) |
| Endpoints | app/api/playout/v1/{schedule,now-airing,whoami}/route.ts |
| Admin API + screen | app/api/admin/playout-keys/**, components/admin/playout-keys-page.tsx, /admin/streams/playout, nav item under Streams |
| Guide readers | lib/api/schedule.ts (`listScheduleBetween`, so /api/schedule, schedule page, channel page, reports), lib/api/epg.ts (`getSchedule`, so landing week grid and now/next) |

## Guide rule (decided once, lib/playout/guide-resolve.ts)

Wherever the main channel has published a window covering a moment, the weekly grid is dropped for that moment and the
published items stand in (kind `playout`). Elsewhere the grid shows as before. Dated rows are untouched. Coverage is the
union of published windows; an empty window still counts. Published items are unfiled, so they show under Everything only.

## Open or uncertain

- No SSE "schedule changed" event exists; open pages see a new guide on their next fetch. now-airing events are emitted.
- A missing scope answers 403 `FORBIDDEN_CHANNEL` because the contract has no scope code. Worth adding `FORBIDDEN_SCOPE` to the contract.
- Rate limiter is in memory, per container. Fine on one droplet; a restart forgives the window.
- Only the main channel feeds the site-wide guide.
- Verified against a throwaway local Postgres only. Not deployed, not run against production.

## Deploy

Merge to dev, then staging, then main as usual; the deploy runs `db/migrate.ts`, which applies 0058. No new env var.
Rollback: revoke keys in the dashboard (stops publishing at once), the guide falls back to the grid on its own when
no window is published; the tables can stay.

## Review pass (8 December 2026)

- Phase 2 groundwork added to migration 0058 (edited in place, it had not shipped): `playout_schedule_items` is one row
  per programme, unique on (stream_id, item_id), with `updated_at` and `deleted_at`. A window replace upserts the listed
  items (newest `updatedAt` wins, a tombstone is revived by a newer change) and tombstones unlisted items that start in
  the window and have not changed since the body's `generatedAt`. Every reader skips tombstones. An item id must now be
  unique within one body. `updatedAt` is optional per item, a future value is clamped to now. Documented in PLAYOUT-API.md.
- Verified against a throwaway Postgres: migration applies twice cleanly and upgrades the earlier shape of the table.
