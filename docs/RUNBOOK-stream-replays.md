# Runbook: stream replays and live rewind (22 December 2026)

What it is: every broadcast of a channel (an admin Streams row) is recorded while it runs, can be rewound to its
start while live, and becomes a replay video on the channel page when it ends. The 24/7 main channel is never
recorded. Design: `docs/superpowers/specs/2026-12-22-stream-replays-design.md`.

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Recordings model | `lib/recordings/` | The only writer of `stream_recordings` and `stream_recording_segments`; turns a finished recording into a VOD |
| Who is recorded | `lib/recordings/policy.ts` `recordDecision` | RTMP ingest, not deleted, Save replays on, never the main channel |
| Recorder | `deploy/restream/recorder.mjs`, compose service `recorder` (profile `record`) | Copies nginx's segments to Spaces as they appear; no transcode |
| Recorder API | `/api/internal/recordings/{plan,segments,thumbnail,finalize}` | Bearer `RESTREAM_SECRET`, same as the restream relay |
| Playlists | `/api/replays/<id>/master.m3u8?k=`, `/api/replays/<id>/<rung>.m3u8` | EVENT while live (rewind), VOD with ENDLIST after |
| Live rewind | `/api/streams/<id>/dvr`, `components/stream/live-rewind.tsx` | The live feed player is unchanged; rewinding swaps to the recording |
| Channel page | `/api/streams/<id>/videos`, `components/stream/channel-videos.tsx` | Past broadcasts and Videos |
| Migration | `db/migrations/0060_stream_replays.sql` | Also makes `vods.pillar` and `clips.pillar` optional (they failed with a 500 when empty) |

## First start on the server (once, after the deploy that carries migration 0060)

Nothing new goes in `/srv/evotv/.env`: the recorder reads `RESTREAM_SECRET`, `SPACES_REGION`, `SPACES_BUCKET`,
`SPACES_KEY` and `SPACES_SECRET`, which the relay and the app already use.

```
cd /srv/evotv
docker compose --profile rtmp --profile record build recorder
docker compose --profile rtmp --profile record up -d --no-deps recorder
docker compose --profile rtmp --profile record logs --tail 20 recorder   # expect: "recorder up: sink s3, ..."
```

After that, `deploy.sh` rebuilds and (only if the image changed) recreates it on every deploy, because its
container exists. Restarting it mid-broadcast loses nothing: nginx keeps 300 s of segments and the recorder
resumes from what the app says it already has.

Both profiles every time: the recorder depends on nginx-rtmp (profile `rtmp`), and compose refuses `--profile
record` alone with "depends on undefined service". Done on production 22 December 2026.

To switch recording off everywhere: `docker compose --profile rtmp --profile record stop recorder`. Broadcasts keep going; the
open recording is finished with what it has after 10 minutes (`FINALIZE_TIMEOUT_MS`).

## Proving it on production (Chrome, desktop and 390x844)

1. Make a test channel in admin Streams (Save replays is on by default). Point OBS at it.
2. Go live for a minute. On `/stream/<channel>` the bar under the player shows "From the start" and "30 s".
   Press "From the start": the picture is the first seconds of the broadcast; "Go live" returns.
3. Stop OBS. The stream ends after its reconnect window ("If the feed drops", default 5 minutes). Within
   seconds after that, the page shows "This broadcast has ended" and "Watch the replay", and the replay is under
   Past broadcasts and in admin Library with a Replay label.
4. Open the replay: it plays from the start and seeks. In devtools the segments come from the Spaces CDN with
   no CORS error (the bucket allows GET from evotv.co; `deploy/spaces-cors.mjs`).
5. The 24/7 channel shows no rewind bar and gets no replay.

## Cost

Storage is the sum of the rungs: about 2.7 GB per broadcast hour without 1080p, about 5 GB with it. The Spaces
plan includes 250 GB, then 2 US cents per GB per month. Replays are kept forever (owner, 22 December 2026: "The
replays are kept forever."); deleting one in the Library stops it playing but keeps its files.

## Backups (owner, 22 December 2026: "Use the Google drive for now")

A replay is two things, and both are copied out of DigitalOcean every night by `backup.sh` (01:30 Lagos) into the
EVO TV Google Drive backup folder:

| Part | Where it lives | Copy in Drive |
|---|---|---|
| The rows (which video, which channel, the playlists' index) | managed Postgres | `database/`, encrypted with age, 30 days kept |
| The video segments and thumbnails | Spaces bucket | `media/`, same keys as in the bucket, never deleted or overwritten |

The Drive had 3.2 TB free of 5 TB on 22 December 2026. The job keeps 20 GB free whatever happens, copies what fits
when room runs short, and logs `MEDIA DRIVE NEARLY FULL` (journal tag `evotv-backup`) until room is made. Last result:
`/var/backups/evotv/media-last`. A test of the media step alone: `BACKUP_PART=media /srv/evotv/backup.sh`.

Restore after losing the bucket: copy `media/` back into a bucket (`rclone copy <drive folder>/media spaces:<bucket>
--s3-acl public-read`), then point `SPACES_*` at it. After losing the database too, restore the newest dump first
(`docs/RUNBOOK-new-do-account-2026-11-30.md`, Part 7).

## Troubleshooting

| Symptom | Look at |
|---|---|
| No rewind bar on a live channel | `docker compose logs recorder`; `select * from stream_recordings order by started_at desc limit 3`. The bar needs at least one segment |
| `plan failed ... 403` in the recorder log | `RESTREAM_SECRET` differs between the app and the recorder |
| Recording stuck in `finalizing` | The recorder is down; the app finishes it after 10 minutes with what arrived |
| Replay plays only 360p and 480p | Expected for a viewer without HD; the master drops 720p and 1080p through `filterMaster`, as live does |
| A replay is missing a rung | A rung covering under 90% of the broadcast is left out of the master on purpose (`RUNG_COVERAGE_MIN`) |
