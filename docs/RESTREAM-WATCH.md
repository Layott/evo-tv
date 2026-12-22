# Restream watch

One model, `lib/restream-watch/`. Admin page: `/admin/restream-watch` (broadcast room; ending sign-ins and banning
need an admin).

| Watcher | On when | Needs on the server |
|---|---|---|
| Source alarm | always, unless the `restream_source_alarm` flag is off | the edge log and, for server and VPN networks, `asn.mmdb` |
| YouTube | `YOUTUBE_API_KEY` set | a watch window, words, and the `framer` worker |
| Twitch | `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` set | the same |
| Telegram | put aside | `deploy/restream-watch/telegram/README.md` |

## Server steps (not done by a deploy)

1. Migration `0068_restream_watch` runs with the normal deploy.
2. Recreate Caddy and the API containers so the `edge_log` volume and the log block apply.
3. `geoip-refresh.sh` (copy the new one to `/srv/evotv/`) also fetches the network database.
4. Add the cron line: `*/5 * * * * /srv/evotv/cron.sh restream-watch`.
5. For the YouTube watcher: put `YOUTUBE_API_KEY` (a Google Cloud key restricted to the YouTube Data API v3) in
   `/srv/evotv/.env`. For Twitch: register an application at dev.twitch.tv and put `TWITCH_CLIENT_ID` and
   `TWITCH_CLIENT_SECRET` there. Then `docker compose up -d --no-deps api-1 api-2` (a restart does not reread `.env`).
6. For picture matching: make sure `RESTREAM_SECRET` is set (16 characters or more), then
   `docker compose --profile rtmp --profile restream-watch up -d --build --no-deps framer`.
7. In the admin, Restream watch: add a watch window, the words to search for and the channels allowed to carry it.

## What is kept, and for how long

Sources: a salted hash of the address, the network, the client name and counts, 7 days. Alarm entries (with the
account's name and email): 30 days after last seen. Caddy's video request log: no query strings or referrers, two
files of 20 MB, the rolled one dropped after 48 hours. Our frames: 12 minutes.

## What it can and cannot see

- The alarm only sees what reaches our server. A screen recording of a normal player looks like a viewer; the code on
  the picture and the picture match are for that.
- On a mobile carrier's shared address a segment request is never counted to an account.
- A segment request names no account. It is counted to the account seen on the same address when there is exactly one.
- The picture match compares their preview picture with our frames from the last 12 minutes, taken every 10 seconds. A score of 82% or more
  alerts; 75% or more is listed. A person decides.
- Reading the account code out of their picture (text recognition) is not built: it needs a heavy extra program. Read
  it by eye and look it up under Sign-in forensics.
- Kick, Facebook, TikTok and X are not searched. Check them by hand on event days.
- The match is strongest on pictures that hold still: studio cameras, casters, scoreboards, match screens, a
  channel's own layout. A preview picture taken mid-fight, between two of our frames, can score like a stranger's.
  Each search takes a fresh preview picture, so an event gives many chances.
