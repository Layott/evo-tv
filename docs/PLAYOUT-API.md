# Playout publishing API

This is the public spec. Any website can implement it, and evotv.co is one implementation. The contract below (version 1 and the phase 2 additions) is
shared with the OBS plugin and is not changed here; the evotv.co specifics and the setup steps follow it.

# Playout publishing API, version 1 (shared contract for the plugin and evotv.co)

Any website can implement this. evotv.co is one implementation.

Auth: `Authorization: Bearer <playout key>` on every request. The key alone decides which channel the
request may write; a body `channel` that does not match the key's channel is refused. HTTPS only (http
allowed only to localhost for testing).

Envelope (every response): `{ "status": "ok"|"error", "data": {...}|null, "message": "plain words", "code": "MACHINE_CODE"|null }`.
Codes: `UNAUTHORIZED` (401 missing/unknown/revoked key), `FORBIDDEN_CHANNEL` (403), `INVALID_BODY` (422),
`RATE_LIMITED` (429, with Retry-After), `SERVER_ERROR` (500).

## POST {base}/api/playout/v1/schedule
Replaces everything the key's channel has stored in the window [from, to) with `items`.
```json
{
  "format": "evotv-playout-schedule",
  "version": 1,
  "channel": "<optional, informational; must match the key's channel if present>",
  "generator": "EVO TV Playout 0.2.0",
  "timezone": "Africa/Lagos",
  "generatedAt": "2026-12-08T10:00:00.000Z",
  "from": "2026-12-08T00:00:00.000Z",
  "to": "2026-12-22T00:00:00.000Z",
  "items": [
    { "id": "uuid", "start": "2026-12-08T19:00:00.000Z", "end": "2026-12-08T19:24:00.000Z",
      "title": "One Piece", "subtitle": "S1E1", "kind": "file" }
  ]
}
```
Rules: items sorted by start; every item inside [from, to) by its start; `end > start`; `kind` is `file` or
`live`; title 1..200 chars, subtitle 0..300; at most 5000 items and 62 days per request; no file paths or
scene names are ever sent (private to the streaming PC). Response data: `{ "stored": n, "from": ..., "to": ... }`.

## POST {base}/api/playout/v1/now-airing
```json
{ "live": true, "title": "One Piece", "subtitle": "S1E1", "startedAt": "2026-12-08T19:00:00.000Z",
  "endsAt": "2026-12-08T19:24:00.000Z", "itemId": "uuid", "kind": "file" }
```
`live: false` means the channel is off air. Response data: `{ "ok": true }`.

## GET {base}/api/playout/v1/whoami
Returns `{ "channel": { "id", "name" }, "keyLabel", "scopes": ["schedule","now-airing"] }` so the plugin can
show "Connected to EVO TV Channel as <label>" and test a key before saving.

## XMLTV (plugin file export, no server needed)
Standard XMLTV `<tv>` with one `<channel id>` and `<programme start stop channel>` (times as
`YYYYMMDDHHMMSS +0100`), `<title>`, `<sub-title>`; same window rules.

---

# Phase 2 additions (two-way sync and media library), binding for both sides

Owner decisions (8 December 2026): per programme the LATEST change wins; the plugin shares only folders the
operator picks; names and lengths are shared, never the video files. Same auth, envelope and codes as v1.
New key scopes: `library` (send the media list) and `sync` (two-way schedule). whoami lists them.

## POST {base}/api/playout/v1/library   (scope: library)
Full replace of the key channel's media list. Files not listed are marked missing (kept, so mappings survive).
```json
{
  "format": "evotv-playout-library", "version": 1, "generatedAt": "ISO",
  "folders": [ { "id": "f1", "label": "One Piece" } ],
  "scenes": [ "Live Studio", "Match Desk" ],
  "files": [ { "id": "sha1 of folderId + '/' + relativePath (lowercase)", "folderId": "f1",
               "relativePath": "Season 1/One Piece 001.mp4", "name": "One Piece 001.mp4",
               "durationMs": 1440000, "sizeBytes": 734003200, "modifiedAt": "ISO" } ]
}
```
Rules: relativePath uses forward slashes, never a drive letter or anything above the shared folder; at most
20000 files per request (body up to 8 MB on this route); folder `label` is the folder's own name only.
Response data: `{ "files": n, "missing": m }`.

## GET {base}/api/playout/v1/schedule/changes?since=<cursor>&from=ISO&to=ISO   (scope: sync)
Every item in [from, to) changed after `since` (omit `since` for the full window), tombstones included.
```json
{ "cursor": "opaque", "items": [ { "id": "uuid", "start": "ISO", "end": "ISO", "title": "", "subtitle": "",
  "kind": "file|live", "fileId": "id or null", "inPointMs": 0, "outPointMs": 0, "scene": "name or null",
  "updatedAt": "ISO", "deletedAt": "ISO or null", "origin": "website|plugin" } ] }
```

## POST {base}/api/playout/v1/schedule/changes   (scope: sync)
```json
{ "generatedAt": "ISO",
  "items": [ { "id", "start", "end", "title", "subtitle", "kind", "fileId", "inPointMs", "outPointMs", "scene", "updatedAt" } ],
  "deletions": [ { "id": "uuid", "deletedAt": "ISO" } ] }
```
Server applies each item and deletion by latest `updatedAt`/`deletedAt` (a later edit beats an earlier
delete and the other way round; on an exact tie the server copy stays). `updatedAt` in the future is clamped
to now. Response data: `{ "cursor": "opaque", "applied": ["id"], "rejected": [ { "id", "reason": "older", "current": { ...item } } ] }`.

`fileId` refers to the library; the plugin maps it to its own local path. `scene` must be one of the scenes
the plugin reported. A website item whose file is missing on the PC shows "File missing" on both sides and
the plugin plays the filler. The v1 window `POST /schedule` stays for one-way publishers.

## Phase 2 clarifications (8 December 2026, from the first server build)
- `GET /schedule/changes` returns at most 5000 items per call, oldest change first. Keep calling with the
  returned `cursor` until a call returns fewer than 5000 items.
- Keep the cursor from GET. The cursor in a POST response is the position just before that push, so using it
  never skips a change you have not pulled yet; it may repeat your own changes, which are harmless to apply.
- Applying an item you already hold with the same `updatedAt` changes nothing.

## evotv.co specifics for phase 2

### Keys and scopes
A key now carries any of four scopes: `schedule`, `now-airing`, `library`, `sync`. Existing keys keep what they had; new keys made in the dashboard (Streams, Playout keys) tick all four by default. A request to an endpoint whose scope the key lacks is a 403 `FORBIDDEN_CHANNEL`. `whoami` lists the key's scopes.

### Library
- `POST /library` is a full replace of the channel's list in one transaction. Folders and scenes are stored as sent; a file the body no longer lists is kept with `missing_at` set (Missing in the dashboard) and its show, season and episode mapping stays. A file that comes back loses the flag. A re-send never undoes a mapping.
- Refused with 422 `INVALID_BODY`: a `relativePath` that is absolute, has a drive letter or a backslash, or climbs with `..`; a folder `label` or file `name` with a slash, a backslash or a drive letter (they are plain names); a file whose `folderId` is not in `folders`; repeated ids; more than 20000 files; a body over 8 MB (this route only; the others stay at 2.5 MB).
- The scene list replaces the previous one. A scene can only be used by a programme while it is in the list.

### Schedule changes
- `GET /schedule/changes` needs `from` and `to` (at most 62 days). The cursor is an opaque string; a bad one is a 422. Items come oldest change first. With nothing newer the same cursor comes back with an empty `items`. Without `since` the whole window is returned, tombstones included (`deletedAt` set). At most 5000 items come back per call: when you get 5000, call again with the cursor until fewer arrive. A change that moves a programme out of the window is not reported for that window.
- A cursor is only meaningful for the channel that issued it, and the safe way to use it is the one cycle: pull, merge, push, keep the cursor from the pull.
- Change numbers cannot be missed by a cursor: every write that numbers a channel's programmes takes a per-channel transaction advisory lock (`lockChannelChanges`) before its first number and holds it to commit, so numbers are handed out and committed one writer at a time and every committed change is numbered below every in-flight one. A reader holding a cursor therefore never misses a change numbered under it. `GET` reads the channel's head before it lists, for the same reason.
- `POST /schedule/changes` applies items and deletions by latest time: an item applies when its `updatedAt` is strictly later than the stored one, a deletion when its `deletedAt` is strictly later than the stored `updatedAt`. A tombstone counts at its deletion time, so a later edit revives it and an older edit cannot. On an exact tie the server copy stays and the item comes back in `rejected` with `reason: "older"` and the server's copy in `current`. Deleting something already deleted, or never stored, is reported as applied. A time in the future is clamped to now.
- The `cursor` in a POST response is the channel's position just before that push, so it never skips a change the plugin has not pulled; the plugin reads its own push back once, which changes nothing.
- Refused with 422: a scene that was not reported with the library; a `live` item with a `fileId`; a `file` item with a `scene`; `end` not after `start`; an item longer than 72 hours; `outPointMs` not after `inPointMs` (0 means play to the end of the file); the same id twice, or in both `items` and `deletions`.
- The v1 window `POST /schedule` is unchanged. Its items are stored as `origin: "plugin"` and a window re-sent with the same items changes nothing and does not bump the cursor. An item with no `updatedAt` counts as changed at the body's `generatedAt` (never later than now), so a website edit or deletion made after the body was generated is newer and is neither overwritten nor tombstoned by it. A one-way item never removes a `fileId` or `scene` an editor attached, unless its kind cannot carry it.

### The guide rule
The guide keeps its one rule (a published window replaces the weekly grid for the moments it covers) and now treats a day the website editor or the sync has touched as a published day: each programme written that way records its channel day (Africa/Lagos) as a published window of exactly that day. A day listing programmes shows only them; a day an admin hands back to the weekly rotation shows the grid again.

### Dashboard
Under Schedule: **Media library** (`/admin/schedule/library`) maps files to shows, seasons and episodes, one at a time or by folder with episode numbers proposed from the file names; **Channel schedule** (`/admin/schedule/channel`) builds a channel day from the library (add, edit, In/Out, live blocks with a reported scene, chain times, copy day, hand the day back). Room: `editorial` or `broadcast` (either opens both pages and every route they call; the nav, the page guard and the API read one list, `PLAYOUT_PLANNING` in `lib/auth/capabilities.ts`, so a programmer and a broadcast operator can plan the channel while the playout keys stay in `broadcast` only). Every write is in the audit log with before and after.

### Deploying phase 2
Apply migration `0059_playout_library_and_sync` (idempotent: a sequence, six columns on `playout_schedule_items`, three new tables). No new environment variable. If a reverse proxy sits in front of the app, its body limit must allow 8 MB on `/api/playout/v1/library`.

# evotv.co specifics

## Base URL

`https://api.evotv.co` (the plugin's "address" field). All three endpoints live under `/api/playout/v1/`.

## Where to create a key

Dashboard, Streams, **Playout keys** (`/admin/streams/playout`). You need the `broadcast` capability (head admin,
admin and the roles that hold broadcast).

1. Press **New key**.
2. Name it after the machine that will hold it, for example "Office streaming PC".
3. Pick the channel by name. A key can publish to that one channel only.
4. Tick what it may do: `schedule` (publish the programme list), `now-airing` (report what is on air), `library` (share the media list) and/or `sync` (two-way schedule).
5. Copy the key from the dialog. It looks like `evtv_pk_1a2b3c4d_` followed by 64 hex characters. **It is shown once.**
   The server stores only a SHA-256 of it, so a lost key cannot be recovered: revoke it and make a new one.

Revoking is immediate (the very next request gets `UNAUTHORIZED`). The row stays on the list with its revoked time.
Every create and revoke is written to the audit log (the key itself and its hash never are). The list shows when each
key was last used and from which address.

## Keys, scopes and refusals

| Situation | Answer |
|---|---|
| No `Authorization` header, a key we do not know, a revoked key, a key whose channel was deleted | 401 `UNAUTHORIZED` (all four look the same on purpose) |
| Key lacks the scope for the endpoint (`schedule` for `/schedule`, `now-airing` for `/now-airing`) | 403 `FORBIDDEN_CHANNEL` |
| Body `channel` is present and is neither the key's channel id nor its name (case-insensitive) | 403 `FORBIDDEN_CHANNEL` |
| Body breaks a rule in the contract | 422 `INVALID_BODY`, `message` names the first field at fault |
| Over the limits below | 429 `RATE_LIMITED` with `Retry-After` seconds |

`whoami` needs no particular scope: any live key may ask who it is.

Rate limits (per minute, fixed window): 60 requests per key, 120 per client address, and 20 refused attempts per
client address (a guessing run is slowed to a crawl). Bodies over about 2.5 MB are refused.

## What the schedule does on evotv.co

- `POST /schedule` replaces, in one transaction, every stored item of the key's channel whose start is in
  `[from, to)`, then stores the new ones. Items outside the window are never touched, so publish a fortnight today
  and the next fortnight tomorrow without losing either.
- **One row per programme, newest change wins.** Each item's `id` is the programme's stable id: publish the same id
  again and the row is updated in place, so an id must be unique within one body (a repeat airing needs its own id).
  An item may carry an optional `updatedAt` (ISO 8601, when that programme last changed at the publisher); when absent
  it is the time the request was received, and a value in the future is treated as now. A stored programme is only
  overwritten by an item whose `updatedAt` is the same or newer. The optional body-level `generatedAt` plays the same
  role for removals.
- **Missing means removed, softly.** A programme that starts inside `[from, to)` and is not listed is tombstoned
  (`deleted_at`), not deleted, and only when it has not changed since the body's `generatedAt`. Tombstoned rows are
  invisible to every reader (the guide included) and a later item with the same id and a newer `updatedAt` brings it back.
- The window itself is remembered, even when `items` is empty ("nothing airs here" is an answer).
- Overlapping items are accepted. Items are kept as sent.
- **The guide follows it.** The main channel's guide (`/api/schedule`, the schedule page, the landing page week grid,
  the channel page, the app) shows the published items wherever a published window covers the moment, and the
  repeating weekly grid (`epg_slots`) everywhere else. Dated rows (episode premieres, scheduled streams, matches)
  are unaffected. Published rows come back with `kind: "playout"`, no pillar (they appear under Everything, not under
  a single pillar filter), and `watchUrl: "/channel"` while on air. Only the channel marked as the main channel feeds
  the site-wide guide; other channels' schedules are stored and accepted but do not appear in it.
- There is no live "schedule changed" event today, so an open page picks the new guide up on its next fetch. Now-airing
  changes do push to open pages through the existing `stream:<id>:now-airing` events.

## now-airing on evotv.co

`POST /now-airing` runs the same code as the older shared-secret hook (`/api/internal/now-airing`, `PLAYOUT_SECRET`),
which keeps working unchanged for ffplayout. `live:false` takes the channel off air and clears the line; `live:true`
sets the title, subtitle, start time and item id and emits the stream status, now-airing and live-now events.

## Examples

```bash
KEY=evtv_pk_xxxxxxxx_...        # from the dashboard
curl -s https://api.evotv.co/api/playout/v1/whoami -H "Authorization: Bearer $KEY"

curl -s -X POST https://api.evotv.co/api/playout/v1/schedule   -H "Authorization: Bearer $KEY" -H "Content-Type: application/json"   -d '{"format":"evotv-playout-schedule","version":1,"from":"2026-12-08T00:00:00.000Z","to":"2026-12-09T00:00:00.000Z",
       "items":[{"id":"a1","start":"2026-12-08T19:00:00.000Z","end":"2026-12-08T19:24:00.000Z","title":"One Piece","subtitle":"S1E1","kind":"file"}]}'

curl -s -X POST https://api.evotv.co/api/playout/v1/now-airing   -H "Authorization: Bearer $KEY" -H "Content-Type: application/json"   -d '{"live":true,"title":"One Piece","subtitle":"S1E1","itemId":"a1","kind":"file"}'
```

## How to connect the OBS plugin (plain words)

1. On evotv.co, open the dashboard, then Streams, then Playout keys. Press New key, name it after the PC, pick the
   channel, leave all four abilities ticked, and copy the key from the box that appears. You cannot see it again.
2. In OBS, in the EVO TV Playout dock press **Settings**, then under **Send to websites** press **Add**.
3. In the address field type `https://api.evotv.co`.
4. Paste the key into the key field.
5. Press **Test connection**. It should say it is connected to the channel by the name you gave the key, and list what
   the key may do. If it says the key is not recognised, the key was copied wrongly or was revoked: make a new one.
6. Leave **Send the schedule** and **Send what is on air now** ticked and press OK. From then on the plugin sends the
   real schedule and what is airing, and the guide on the website and in the app follows it.
7. To plan the channel from the dashboard as well (phase 2): in the plugin's Settings add the video folders under
   **Shared folders**, and in this website's entry tick **Two-way sync** (it turns on **Share the media list** and
   replaces the one-way schedule). The files appear under Schedule, Media library; programmes made under Schedule,
   Channel schedule play on the PC; changes on either side reach the other, the latest change per programme wins.

If a PC is lost or the key leaks, go back to Playout keys and press Revoke. The key stops working at once.

## For the person deploying this

Apply migration `0058_playout_keys_and_schedule` (creates `playout_keys`, `playout_schedule_items`,
`playout_schedule_windows`; idempotent). No new environment variable is needed.
