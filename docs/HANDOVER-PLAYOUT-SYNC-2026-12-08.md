# Handover: playout phase 2 (library, two-way sync, schedule editor), 8 December 2026

Branch `feature/playout-two-way-sync`, PR to `dev`. Contract: `docs/PLAYOUT-API.md` (phase 2 additions, copied verbatim from
`_tools/PLAYOUT-API-contract.md`, plus the evotv.co specifics section).

## What was built
- Scopes `library` and `sync` on playout keys (admin create dialog ticks all four; old keys unchanged).
- `POST /api/playout/v1/library` (8 MB, 20000 files, full replace, unlisted files marked missing, mappings survive, scenes stored).
- `GET` and `POST /api/playout/v1/schedule/changes` on the SAME `playout_schedule_items` table (new columns file_id, in/out points,
  scene, origin, change_seq from sequence `playout_change_seq`). Latest change wins, tombstones, ties keep the server copy, future
  times clamped. v1 window POST unchanged (quiet when nothing changed).
- Admin: Schedule > Media library (`/admin/schedule/library`) and Schedule > Channel schedule (`/admin/schedule/channel`). Room editorial
  (it plans what airs, keys stay in broadcast). All writes audited with before and after.
- Guide rule: a programme written by the editor or the sync records its Lagos channel day as a published window
  (`pday_<stream>_<date>` rows in `playout_schedule_windows`), so the guide shows that day's programmes instead of the weekly grid.
  "Use the weekly rotation for this day" removes the programmes and the mark.
- Migration `0059_playout_library_and_sync` (hand written, idempotent; verified on top of 0058 twice and on top of `drizzle-kit push`).

## Verified
Throwaway Postgres only. tsc, `pnpm test` (449, DB tests included), audit/seo/roles/readback coverage, `pnpm build`, and a curl
walk on a local `next start`: library, auto-match, map, editor create, GET changes, older plugin edit rejected, newer applied, guide row.

## Open
- Cursor can in theory skip a change committed out of order by a concurrent transaction (single writer in practice). A periodic
  full pull (no `since`) on the plugin side cures it.
- Browser walk of the two new pages (desktop and 390 px) is NOT done: no Chrome use allowed in this task. Needs a pass by whoever has it.
- The contract does not say a POST cursor is only safe after a pull; documented in the evotv.co specifics.
