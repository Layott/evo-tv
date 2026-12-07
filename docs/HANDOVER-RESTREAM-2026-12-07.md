# Handover, 7 December 2026: restream and the server-made ladder

Branch `feature/restream-and-ladder`. Decision and numbers: `docs/DECISION-restream-and-ladder.md`.
Server runbook: `docs/RUNBOOK-transcode-server.md`.

## Where the ask came from
Owner, in session, 7 December 2026: one stream in, the website makes 360/480/720/1080 and
forwards to Twitch, YouTube, TikTok and Kick with options per stream. Owner chose all three
offered paths (forwarding only, forwarding plus server sizes, write-up first).

## Models and their owners
- `stream_destinations`: `lib/restream/store.ts` is the only writer. Key encrypted with
  `lib/crypto/secret-box.ts` (AES-256-GCM, `SECRET_BOX_KEY`), only `key_last4` is ever shown.
- `streams.server_ladder_enabled`, `streams.server_ladder_rungs`: written by the existing
  `PATCH /api/admin/streams/[id]`, read back in the list select (`pnpm readback:coverage`).
- Rung list and encoder settings: `lib/video/rungs.ts` (the transcoder is told them by the plan
  endpoint, so they cannot drift from the advertised ladder).
- Which destinations run, which streams need the transcoder: `lib/restream/plan.ts`.

## Moving parts
- Admin: `components/admin/restream-panel.tsx`, `app/api/admin/streams/[id]/restream/**`. Every write
  is audited (`stream.destination.create|update|delete`), key redacted.
- Agents: `deploy/restream/` (`relay.mjs`, `transcoder.mjs`, shared `common.mjs`, pure `logic.mjs`).
  They poll `GET /api/internal/restream/plan?scope=relay|ladder` and report to
  `POST /api/internal/restream/status` (bearer `RESTREAM_SECRET`).
- nginx: new `ingest` application (HLS off) in `deploy/nginx-rtmp.conf` and the local twin.
- Compose: `restream-relay` (profile `restream`, not `rtmp`) and `transcoder` (profile `transcode`).

## Found on the way (not in the ask)
- nginx-rtmp with `worker_processes auto` hides a live stream from RTMP play and `/stat` in every
  worker but the publisher's. HLS never noticed. `worker_processes` stays `auto` (default path
  unchanged); it must be set to 1 before the relay or ladder is switched on (runbook).
- RTMP play is open to the world on `live` (a way round the Premium gate on 1080p). Left as it was
  on purpose; worth its own PR. The new `ingest` application is private-range play only.
- `hls_variant` BANDWIDTH for `_low` and `_hi` is below the measured server-ladder peaks. Left
  unchanged so existing master playlists are identical; raise it when the server ladder goes live.
- Review pass (7 December 2026): compose `:?` interpolation would have broken `docker compose` for
  every service when RESTREAM_SECRET is unset; relay profile moved off `rtmp`; SSRF checks widened
  and repeated against live DNS in the plan endpoint; ladder refused while no transcoder polls;
  audit rows carry no ciphertext.

## Verified locally
See the PR body. Not verified: the admin screen in a browser (Chrome was out of bounds for this
task), any real platform (no keys), the droplet, real footage, a real transcode server.

## Open
- Owner steps: three env secrets, paste platform keys, decide on the server (see decision doc).
- Relay always prefers the untouched input; a per-destination source choice is not built.
- Twitch simulcast rules and the platform ingest details in the decision doc are from memory.
