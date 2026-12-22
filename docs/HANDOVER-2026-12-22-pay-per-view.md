# Pay per view, 22 December 2026

Owner: "There should be options to add prices for specific livestreams or VODs, that users can pay a one time fee for
and either access forever or for like a month. editable options". Branch `feature/pay-per-view` (web and app).

## Model

`lib/access/` owns `price_options`, `paid_items`, `item_purchases`. `rules.ts` decides paid items; `lib/api/playback.ts`
is the access function for every video; `check.ts` asks it again at delivery; `gate.ts` builds addresses and closes
files; `token.ts` signs them.

## Sign in to watch anything (owner, 22 December 2026, later the same day)

- Every live playlist and segment is served only under `/hls/t/<token>/`; Caddy answers 403 to every other `/hls`
  address. The marker folder, `HLS_GATE_DIR` and the `gated_data` volume are gone.
- Every replay, episode, video and clip is played through `/api/replays` or `/api/media` with a token; recorder
  segments are uploaded private; the reminders job closes every video file still public (ad creatives excluded).
- A token is bound to a session, re-checked every 30 s, never lapses while it is being played, and can be renewed at
  `GET /api/playback/renew?t=` by the same session. Players keep the address they have while only the token differs.
- `describeMediaToken(token)` in `lib/access/check.ts` gives account, session and device for the screens limit and
  the account code.
- Relay and transcoder read RTMP from nginx inside Docker; the recorder reads the `hls_data` volume. None use public
  HLS.

## Before and during the deploy

- Migration `0066_pay_per_view` must merge AFTER `0064` and `0065` (Drizzle skips a `when` older than the last one
  applied).
- Caddyfile and compose change: recreate Caddy and both api containers together. Old `/hls` addresses stop working
  the moment Caddy reloads, so api and edge must not be deployed apart.
- Rebuild the recorder image (`--profile rtmp --profile record`).
- Run `node deploy/spaces-cors.mjs` on the droplet: segment redirects send `Origin: null` and need the GET rule.
- After deploy, run the reminders cron once; the first sweep sets a private ACL on every past video and segment.

## Proven

- 30 minutes of live playback on the dev server behind real Caddy and nginx-rtmp, token life cut to 4 minutes for
  the run: 903 segments, 0 failures, 0 stalls, 720p refused to the free viewer, plain address 403, no token 401.
- Seven gate rules (session, HD twice, signed out, premium live, renewal owner, expiry) were broken on purpose and
  each broke a test.
- `tests/unit/access-rules.test.ts`, `tests/unit/access-db.test.ts` (needs DATABASE_URL); six rules were broken on
  purpose and each broke a test.
- The two `/hls` blocks of the Caddyfile were run in `caddy:2-alpine` against the dev server: raw files of a sold
  stream 403, free 200, token folder 200, wrong token and HD on a free plan 403. The first matcher refused nothing;
  only this run showed it.

## Not proven, and limits

- No browser walk and no phone run: the screens are typechecked and built only.
- Trailers on show pages, the landing loop, the off-air filler and ads stay public: they are not the programme.
- A pasted outside manifest or link cannot be closed; it is only withheld from signed-out viewers.
- A file that was public before can stay in the CDN cache until it expires.
- Closing files on real Spaces (ACL calls, signed links, CORS) has not run.
- An address can be passed on: it works while that session lives and somebody is playing it (or for 45 minutes).
  Screen recording is untouched.
- Refunds are by hand. A wrong-amount payment is logged `refund by hand` and grants nothing.
- Price comparisons (the R93 step used on Premium) are not on the buy block.

## Left on this machine

Docker image `caddy:2-alpine` (`docker rmi caddy:2-alpine`) and database `evotv_ppv` in `evotv_dev_db`
(`docker exec evotv_dev_db dropdb -U evotv evotv_ppv`), which this worktree's `.env.local` points at.
