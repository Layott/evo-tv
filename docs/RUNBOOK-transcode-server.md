# Runbook: the transcode server (server-made quality ladder)

Companion to `docs/DECISION-restream-and-ladder.md`. Nothing here has been done.
Buying the server needs the owner's yes on the price.

## 0. What it does

One ffmpeg per stream reads the single input from nginx's `ingest` application and
publishes `<streamId>_low`, `_mid`, `_hi` and `_fhd` into `live`. nginx writes the
master playlist exactly as it does for office-made rungs. Which rungs a stream
gets is set in the admin stream sheet (Quality ladder made by the server).

```
office -> rtmp://<droplet>:1935/ingest/<streamId>?key=<secret>   (one 1080p input)
transcode server  -- pulls ingest/<streamId> -->  makes rungs
transcode server  -- publishes live/<streamId>_low|_mid|_hi|_fhd?key=<LADDER_PUBLISH_KEY> -->  droplet nginx
viewers -> https://<host>/hls/<streamId>.m3u8   (unchanged)
```

## 1. Create the server (owner approves the price first)

- DigitalOcean, CPU-Optimized, same region as the droplet (FRA1) and in the same
  VPC, so the two talk over private addresses (free, not counted as transfer).
- 8 vCPU / 16 GiB, 168 USD a month, for all four rungs. 4 vCPU / 8 GiB, 84 USD,
  if 1080p is left out. Prices from DigitalOcean's pricing page, 7 December 2026.
- Ubuntu LTS, Docker from Docker's own apt repository. SSH key only, no password.
- Cloud firewall: inbound SSH from the office IP only. It needs no other inbound
  port; it only makes outbound connections.

Test before committing: create it by the hour (about 0.25 USD an hour at 168 USD
a month), run section 4 for one hour with the real 1080p source, read the CPU
figure, then keep it or destroy it. That replaces the estimate in the decision
document with a measurement.

## 2. What to install on it

```
git clone https://github.com/<owner>/<backend repo>.git /srv/evotv-transcode
cd /srv/evotv-transcode/deploy/restream
docker build -t evotv-restream:latest .
```

Only the `deploy/restream` folder is used (Node 22 and ffmpeg inside the image).
No database, no app, no nginx on this server.

## 3. Point the two ends at each other

On the droplet (`/srv/evotv/.env`), if not already set:

```
RESTREAM_SECRET=<openssl rand -hex 32>
LADDER_PUBLISH_KEY=<openssl rand -hex 32>
```

Redeploy so the app has them. In `deploy/nginx-rtmp.conf` the `ingest` application
already allows RTMP play from the private ranges (10.0.0.0/8 covers
DigitalOcean VPC addresses). If the transcoder is NOT in the VPC, add
`allow play <its public IP>;` to the `ingest` application, redeploy (the deploy script
restarts nginx-rtmp when the file changes) and open 1935 to that address only.

On the transcode server, run:

```
docker run -d --name transcoder --restart always \
  -e API_URL=https://api.evotv.co \
  -e RESTREAM_SECRET=<same value as the droplet> \
  -e RTMP_HOST=<droplet private IP, for example 10.114.0.2> \
  -e PRESET=veryfast \
  evotv-restream:latest node transcoder.mjs
```

`API_URL` is public because the plan endpoint is `/api/internal/restream/plan`,
protected by the bearer secret. The transcoder never receives a stream key or a
platform key: it gets the rung list and the shared publish key only.

## 4. Check it

1. Admin, stream sheet: switch "Quality ladder made by the server" on, pick rungs.
2. Point the encoder at `rtmp://<droplet>:1935/ingest/<streamId>?key=<key>`
   (the sheet shows the exact server address). 1080p, about 5 to 6 Mbps, keyframe
   2 s.
3. `docker logs -f transcoder` shows `<streamId> starting` then `running`.
4. `curl https://<host>/hls/<streamId>.m3u8` lists the rungs you picked.
5. CPU: `docker stats --no-stream transcoder` and `top` for a minute. Keep the
   busiest rung under about 70 percent of the machine so a scene change does not
   drop frames.

## 5. Cost

| | USD per month |
|---|---|
| CPU-Optimized 8 vCPU, 16 GiB | 168 |
| CPU-Optimized 4 vCPU, 8 GiB | 84 |
| Transfer | its own allowance is 6,000 GiB (8 vCPU row); private network traffic to the droplet is not counted |

## 6. Back out

Switch the ladder off on the stream (the office pushes its own rungs as before) or
stop the container. Destroying the server stops the charge; nothing else depends
on it.

## 7. Known limits

- Before you switch the relay or the ladder on, set `worker_processes 1;` in
  `deploy/nginx-rtmp.conf` (it ships as `auto`, the old behaviour, so nothing
  changes for existing streams). nginx-rtmp keeps a live stream in the worker that
  accepted it, so with several workers an RTMP play from another worker hangs and
  `/stat` shows the stream only some of the time. The relay and the transcoder both
  play over RTMP. HLS viewers are not affected either way.
- Server-made rungs need a stream whose publish name is its stream id (every
  stream made in the admin). A partner channel key that names streams freely is
  not supported by the ladder.
- The transcoder does not know the source size. A 720p source selected for the
  1080p rung is upscaled and costs the CPU for nothing.
- No audio in the source: the video rungs are still made.
