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
5. For picture matching: `docker compose --profile rtmp --profile restream-watch up -d --no-deps framer`.

## What it can and cannot see

- The alarm only sees what reaches our server. A screen recording of a normal player looks like a viewer; the code on
  the picture and the picture match are for that.
- A segment request names no account. It is counted to the account seen on the same address when there is exactly one.
- The picture match compares their preview picture with our frames from the last 12 minutes, taken every 10 seconds. A score of 82% or more
  alerts; 75% or more is listed. A person decides.
- Reading the account code out of their picture (text recognition) is not built: it needs a heavy extra program. Read
  it by eye and look it up under Sign-in forensics.
- Kick, Facebook, TikTok and X are not searched. Check them by hand on event days.
- The match is strongest on pictures that hold still: studio cameras, casters, scoreboards, match screens, a
  channel's own layout. A preview picture taken mid-fight, between two of our frames, can score like a stranger's.
  Each search takes a fresh preview picture, so an event gives many chances.
