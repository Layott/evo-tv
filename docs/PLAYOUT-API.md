# Playout publishing API

This is the public spec. Any website can implement it, and evotv.co is one implementation. The contract below is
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

# evotv.co specifics

## Base URL

`https://api.evotv.co` (the plugin's "address" field). All three endpoints live under `/api/playout/v1/`.

## Where to create a key

Dashboard, Streams, **Playout keys** (`/admin/streams/playout`). You need the `broadcast` capability (head admin,
admin and the roles that hold broadcast).

1. Press **New key**.
2. Name it after the machine that will hold it, for example "Office streaming PC".
3. Pick the channel by name. A key can publish to that one channel only.
4. Tick what it may do: `schedule` (publish the programme list) and/or `now-airing` (report what is on air).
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
   channel, leave both abilities ticked, and copy the key from the box that appears. You cannot see it again.
2. In OBS, open the plugin's EVO TV tab.
3. In the address field type `https://api.evotv.co`.
4. Paste the key into the key field.
5. Press **Test connection**. It should say it is connected to the channel by the name you gave the key. If it says the
   key is not recognised, the key was copied wrongly or was revoked: make a new one.
6. Turn on publishing. From then on the plugin sends the real schedule and what is airing, and the guide on the
   website and in the app follows it.

If a PC is lost or the key leaks, go back to Playout keys and press Revoke. The key stops working at once.

## For the person deploying this

Apply migration `0058_playout_keys_and_schedule` (creates `playout_keys`, `playout_schedule_items`,
`playout_schedule_windows`; idempotent). No new environment variable is needed.
