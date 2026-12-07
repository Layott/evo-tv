# One stream in: restreaming and a server-made quality ladder

Written 7 December 2026. Owner's ask (in session): "we can have an option where we
send one stream to the evotv website and then the website breaks it down into the
several different streams, like 360, 480, 720, 1080 and even maybe send to twitch,
youtube, tiktok and kick? with options for us to select what restream options we
want it to do?" Owner chose all three offered paths: forwarding only, forwarding
plus server-side sizes, and write it up first. This is the write-up, and both
are built.

## What was built

| Piece | Where | Needs a bigger server? |
|---|---|---|
| Restream destinations (Twitch, YouTube, Kick, TikTok, custom RTMP), per stream, on/off, key replace, status | admin stream sheet, `stream_destinations`, `deploy/restream/relay.mjs` | No. `-c copy`, no re-encode |
| Server-side ladder (one input in, 360/480/720/1080 out, per stream rung choice) | admin stream sheet, `streams.server_ladder_*`, `deploy/restream/transcoder.mjs`, nginx `ingest` application | Yes, see option B |

Both are off until switched on. Nothing changes for the stream on air today.

## Numbers

Measured on this development machine (16 logical cores, Intel family 6 model 183,
Docker Desktop), x264 `veryfast`, synthetic 1080p30 test video at 6 Mbps in. Not the
droplet, not real footage. Synthetic test video is high detail, so treat the CPU
figures as a cautious (high) estimate of real footage, and the bitrates as
needing a re-check on the real server.

CPU per rung, from `ffmpeg -benchmark`, 30 s of 1080p input, one decode shared
across outputs, in cores busy at real time:

| Rung | Cores busy | Speed vs real time |
|---|---|---|
| 360p only | 0.34 | 28x |
| 480p only | 0.43 | 24x |
| 720p only | 0.63 | 15x |
| 1080p only | 0.93 | 11x |
| All four together | 2.10 | 5.4x |

All four together is less than the sum of the four because the decode and the
scale input are shared. Docker stats on the running transcoder container agreed
for single rungs (33 to 39 %, 42 %, 53 to 58 %, 76 to 87 % of one core).

Segment bitrate over 2 s HLS segments, audio and TS overhead included, with
maxrate 1.1x and a one second buffer (peak per rung against what nginx advertises
in `hls_variant BANDWIDTH`):

| Rung | Average kbps | Peak kbps | Advertised today (unchanged) | Would need if the server ladder is used |
|---|---|---|---|---|
| 360p | 946 | 1,024 | 1,000,000 | 1,100,000 |
| 480p | 1,569 | 1,691 | 1,800,000 | 1,800,000 |
| 720p | 2,858 | 3,261 | 3,200,000 | 3,400,000 |
| 1080p | 5,045 | 5,519 | 5,600,000 | 5,600,000 |

Two rungs peaked above their claim. Those claims are NOT changed by this work, because
the master playlist of every existing stream must stay as it is; raise them when
the server ladder goes live, after re-measuring on real footage. These numbers are
from a dev machine on synthetic high detail video, not the droplet. With the first settings (a two second buffer) peaks
were 1,407 / 2,389 / 4,039 / 7,566 kbps, which is why the buffer is one second.
Raising an advertised number only makes a player more careful; it cannot make a
phone stall.

Prices below are read from DigitalOcean's pricing page text on 7 December 2026
(CPU-Optimized, regular): 2 vCPU 4 GiB 42 USD, 4 vCPU 8 GiB 84 USD, 8 vCPU 16 GiB
168 USD, 16 vCPU 32 GiB 336 USD per month. The page lays the table out in rows
that I matched up by reading the text, so confirm on the checkout screen. The
page lists these as "fast (2.6GHz+), dedicated vCPUs", described as suited to
media streaming. The overage rate of about 0.01 USD per GB was not on the page
text I could read; it is from the project notes and should be checked.

## Option A: forwarding only (copy, no transcode)

The server takes the stream it already has and sends a copy to each platform.
No CPU beyond the network. The cost is upload bandwidth: every destination is one
more copy of the source bitrate leaving the droplet for as long as it is on.

Per destination for a channel that is on air all month (1 Mbps is 324 GB a month):

| Source forwarded | Per destination per month | Four destinations |
|---|---|---|
| 1,681 kbps (what the office ladder measured at its top rung) | about 545 GB | about 2.2 TB |
| 2,928 kbps (720p rung, 2,800 video plus 128 audio) | about 949 GB | about 3.8 TB |
| 5,160 kbps (1080p rung, 5,000 plus 160) | about 1,672 GB | about 6.7 TB |

The droplet's allowance is about 4 TB a month and viewers' HLS already uses it.
Overage is about 0.01 USD per GB, so a 1080p destination is up to about 17 USD a
month if it were all overage. Practical limit: two or three destinations at 720p
or below, and check `bandwidth-watch.sh` after the first week. The relay forwards
whichever copy the relay finds first: the untouched input if the server ladder is
on, otherwise the highest rung the office pushes. That is a choice of source, not
a setting per destination yet.

Platform notes. I could not open these platforms' pages from here, so the details
below are from memory and must be checked before keys are pasted:

- Twitch: `rtmp://live.twitch.tv/app` plus the stream key from the Creator
  Dashboard. H.264 and AAC, keyframe every 2 s, about 6,000 kbps ceiling for most
  accounts. Twitch has changed its rules on simulcasting for Affiliates and
  Partners more than once; read the current Twitch simulcasting guidelines before
  switching it on, because a Partner agreement is a contract and this tool does
  not know about it.
- YouTube: `rtmp://a.rtmp.youtube.com/live2` plus the key from YouTube Studio,
  Go live. Live streaming has to be enabled on the channel first (a wait of up to
  a day on a new channel). Keyframe at most 4 s.
- Kick: RTMPS only. The Stream URL and Stream Key come from the Kick Creator
  Dashboard; the preset in the admin screen is a starting value and the dashboard
  value wins.
- TikTok LIVE: there is no fixed ingest. TikTok issues a server URL and a stream
  key only to accounts that meet its LIVE eligibility rules, and the key is
  generated per session (LIVE Studio or the Go LIVE page). So the key has to be
  pasted again for every session, which suits a show with a fixed start and does
  not suit an unattended 24/7 channel.

What the platforms cannot receive: RTMP carries H.264 video and AAC audio only,
so nothing here sends HEVC or AV1.

## Option B: the server makes the quality ladder

The office publishes one input and a transcoder makes the rungs the players
already use, so the master playlist, the players and the Premium gate on 720p and
1080p are untouched.

CPU budget (this machine, then a conservative translation to the cloud). The 2.10
cores for four rungs is on a fast desktop core. DigitalOcean CPU-Optimized vCPUs
are 2.6 GHz or faster dedicated hyperthreads, which I estimate at roughly half the
per-thread speed of this machine, so four rungs need about 4 to 5 vCPUs flat out.
That is a guess, not a measurement; the runbook has a one hour test on the real
server to replace it with a number.

| Server | USD per month | Fits |
|---|---|---|
| The current 2 vCPU droplet | already paid | Nothing. One 360p rung alone would use 0.34 of this machine's cores and about a vCPU of the droplet; the droplet also serves the site |
| CPU-Optimized 4 vCPU, 8 GiB | 84 | 360, 480 and 720p (1.4 cores here, about 2.5 to 3 vCPU), tight with 1080p |
| CPU-Optimized 8 vCPU, 16 GiB | 168 | All four with about half the machine spare. Recommended if 1080p is kept |
| CPU-Optimized 16 vCPU, 32 GiB | 336 | Two broadcasts at once, or x264 `faster` preset |

Place it in the same region and private network as the droplet (FRA1). Traffic
between servers on the private network is not counted against transfer, so the
transcoder pulling the input (about 5 Mbps) and pushing the rungs back (about
10.5 Mbps) costs no allowance and adds no latency worth the name. The nginx `allow
play` rules already admit the private ranges.

What the office saves. Today it must push each rung itself: 896 + 1,528 + 2,928 +
5,160 kbps, about 10.5 Mbps for all four, against a measured uplink of about 8.4
Mbps. That is why the office sends three rungs and 1080p has needed a stronger
machine. With the server ladder the office sends one 1080p input at about 5 to 6
Mbps, one NVENC session instead of three or four, and 1080p becomes possible.

Risk to know about: the transcoder is a second thing that has to be up. If it
stops, viewers get whatever rungs were last published and then nothing new. The
supervisor restarts it, and the master playlist still names every rung, so a stall
is visible quickly. The office can fall back to pushing rungs itself by switching
the ladder off on the stream.

## Option C: both

The office sends one input. The server makes the four rungs for viewers and, in
parallel, forwards the untouched input to each platform, with no second encode and
no generational loss. Forwarding the original costs the input bitrate (about 5.2
Mbps at 1080p), so with C the destination bandwidth table above applies at the
1,672 GB row unless a destination is pointed at a lower rung (not built; today the
relay always prefers the input).

## Recommendation

1. Switch on A now. It costs nothing to run and the code is done. Start with one
   destination (YouTube is the least restrictive) and watch the bandwidth for a
   week before adding more.
2. Do B only when there is a reason that justifies 84 to 168 USD a month: the
   office uplink cannot carry its rungs, or 1080p Premium is to go on sale. Rent
   the server by the hour for the one hour test in `docs/RUNBOOK-transcode-server.md`
   first (about 0.25 USD per hour at 168 USD a month; DigitalOcean bills per second
   from 1 January 2026 with a 60 second minimum, per its pricing page).
3. C follows B with no further work.

## What needs the owner

Nothing below has been done, and none of it can be done from the repository:

1. Secrets in the droplet's `/srv/evotv/.env`: `RESTREAM_SECRET`,
   `LADDER_PUBLISH_KEY`, `SECRET_BOX_KEY` (commands in `deploy/env.production.example`).
   `SECRET_BOX_KEY` encrypts every saved platform key; lose it and the keys are
   pasted again.
2. Change `worker_processes auto;` to `worker_processes 1;` in `deploy/nginx-rtmp.conf`
   (a PR; nginx-rtmp must keep a stream in the one worker that relay and transcoder
   play from), then start the relay: `docker compose --profile restream up -d restream-relay`.
   It is a separate profile, so `--profile rtmp` alone never starts it.
3. Paste the stream key and server URL for each platform into the stream's
   Restream section. TikTok per session.
4. Decide on option B. If yes: approve the server size and price (84 or 168 USD a
   month, to be confirmed at checkout), then follow the runbook.
5. Read the current Twitch simulcasting rules if Twitch is to be a destination.
