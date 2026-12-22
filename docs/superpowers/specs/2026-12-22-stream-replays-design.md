# Stream replays and live rewind, design (22 December 2026)

## What the owner asked

In session, 22 December 2026:

- "after creating separte cjannels for different stuff, we need ti be able to strram live there and get vods like
  ykutube, basically be bakw to replay the stream likenyoutibe"
- Asked whether viewers go back only after the stream ends, or also while it is live: "Build it all" (both).
- "The 24/7 stay excluded from replays."
- "We can create a channel and it can get live streams and we can upload videos as vods right?" Answer: yes to
  both, but an upload belongs to no channel, so a channel cannot list its own videos. Fixed here too.

"Channel" means a row in admin Streams: it has its own key, its own page (`/stream/<slug>`) and goes live from OBS.

## How it worked before this

- nginx-rtmp writes HLS to the `hls_data` volume and keeps 300 s (`hls_playlist_length 300s`, `hls_cleanup on`).
  Nothing is ever kept longer. `record off`.
- `workers/transcode.ts` was a stream-to-VOD worker, switched off since 16 August 2026 (`AUTO_VOD`), and broken:
  it read `uploads/hls/index.m3u8` (no such per-stream file) and re-encoded three rungs with x264 on the 2 vCPU
  droplet, which would starve a live show.
- Live rewind was removed from the website player in August on purpose: dragging off the live edge re-buffered,
  and the player now holds a fixed ~20 s cushion. The live path must stay exactly as tuned.
- Bug: `on-publish` kept `startedAt` from the previous broadcast (`legacy.startedAt ?? now`), so two broadcasts
  of one channel shared a start time. The reconciler's revive path did the same.

## Approaches considered

1. **Copy the HLS segments nginx already makes, as they are made, to Spaces; index them in Postgres; build
   playlists from the index.** No re-encoding, replay ready seconds after the end, same quality ladder, and the
   same recording serves live rewind. Chosen.
2. nginx `record all` to FLV, then remux to HLS at the end. Records the 24/7 channel too (record is per
   application, not per stream), fills the droplet disk during long broadcasts, and gives no live rewind.
3. Re-enable the old transcode worker. Re-encodes on the droplet (CPU), and the source it needs is deleted
   after 5 minutes anyway.

## The model: a recording

One owner: `lib/recordings/`. Tables `stream_recordings` and `stream_recording_segments` (migration 0060).

- A recording is one broadcast of one channel: from go-live to the moment the stream row stops being live.
  A reconnect inside the stream's reconnect window is the same broadcast (the stream stays live), and the gap is
  marked with `#EXT-X-DISCONTINUITY`.
- Keyed by `(stream_id, session_started_at)`, unique, so two pollers can never open two recordings.
- Who is recorded is decided once, `isRecordable(stream)` in `lib/recordings/policy.ts`: RTMP ingest, not
  deleted, `replays_enabled` on, and **never the main (24/7) channel**.
- Status: `recording` -> `finalizing` -> `ready` (a VOD exists) or `discarded` (under 30 s, or no segments).
- Each segment row: rung, sequence, nginx source name, duration, bytes, discontinuity flag, program date time
  (from the segment file's mtime minus its duration, so rungs line up when a player switches quality), storage key.

## The recorder

`deploy/restream/recorder.mjs`, same image as the relay, its own compose service, reads `hls_data` read-only.
Every 2 s it asks the app for the plan (`GET /api/internal/recordings/plan`, the restream bearer secret), reads
each rung playlist nginx wrote, uploads every segment it has not sent yet to `recordings/<id>/<rung>/<seq>.ts`
(public-read, `video/mp2t`), and reports them (`POST .../segments`). The app owns the prefix and the rung list;
the recorder only moves bytes. It grabs one frame with ffmpeg after ~20 s for the thumbnail (`.../thumbnail`).
When the plan says `finalizing`, it sends what is left and calls `.../finalize`. 300 s of nginx window means a
recorder restart of up to ~4 minutes loses nothing; a longer gap is recorded as a discontinuity, never hidden.
Sinks: `s3` (Spaces, production) and `fs` (local uploads folder, development).

## Playback

- `GET /api/replays/<id>/master.m3u8?k=<ticket>`: master built from the rungs that have segments, BANDWIDTH
  measured from the real segment sizes (peak), filtered for HD through the same `filterMaster` the live master
  uses. One rule for the premium rungs, live and replay.
- `GET /api/replays/<id>/<rung>.m3u8`: media playlist from the index. `EVENT` while recording (this is what
  live rewind plays), `VOD` + `ENDLIST` once ready. Segments are public CDN URLs.
- `GET /api/streams/<id>/dvr`: what the live player needs to offer rewind (signed in only, same as watching).
- The replay VOD row stores `hls_path = /api/replays/<id>/master.m3u8`; `stripVodPlayback` turns it into the
  absolute, ticketed URL, so premium, sign-in and HD rules are the existing ones.

## Product

- When a broadcast ends, a VOD appears on its own: title "<channel title>, <date in Lagos>", the channel's
  description, pillars, rating, game, premium flag, a frame from the broadcast as thumbnail. Admin can rename or
  delete it in the Library like any video, where it carries a Replay label.
- Channel page: "Past broadcasts" (replays) and "Videos" (uploads attached to the channel), newest first.
- Live player: a timeline from the start of the broadcast. Rewinding switches the player to the recording; "Go
  live" switches back to the untouched live feed. Viewers who never rewind get today's live player exactly.
- Admin Streams: "Save replays" switch per channel (default on). The main channel says it is never recorded.
- Admin Library upload and edit: a Channel picker by name; saved on `vods.stream_id`.
- The old `workers/transcode.ts` and `AUTO_VOD` are removed: one thing makes replays.

## Non-goals (this build)

- Chat replay beside the recording.
- Automatic deletion of old replays. Owner, 22 December 2026: "The replays are kept forever." Storage is about
  2.7 GB per broadcast hour (5 GB with 1080p); the Spaces plan covers 250 GB, then 2 US cents per GB.
- Recording the 24/7 channel (owner decision).

## Cost and risk

- CPU: the recorder copies files; the only decode is one thumbnail frame per broadcast.
- Upload from the droplet to Spaces in the same region: the sum of the rungs, about 6 to 12 Mbps while live.
- Playback of replays leaves from the Spaces CDN, not the droplet's 4 TB allowance.
