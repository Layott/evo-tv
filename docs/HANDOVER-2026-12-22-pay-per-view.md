# Pay per view, 22 December 2026

Owner: "There should be options to add prices for specific livestreams or VODs, that users can pay a one time fee for
and either access forever or for like a month. editable options". Branch `feature/pay-per-view` (web and app).

## Model

`lib/access/` owns `price_options`, `paid_items`, `item_purchases`. `rules.ts` decides who may play; `lib/api/playback.ts`
asks it. `gate.ts` closes delivery, `token.ts` makes the addresses a buyer is handed.

## Before and during the deploy

- Migration `0066_pay_per_view` must merge AFTER `0064` and `0065`. Drizzle skips a migration whose `when` is older
  than the last one applied, so merging 0066 first would silently skip the other two.
- Compose adds the volume `gated_data` and `HLS_GATE_DIR`; the Caddyfile adds the `/hls/t/*` and `@sold` rules.
  `deploy.sh` copies both and recreates Caddy because compose changed.
- The recorder image must rebuild (it uploads a sold broadcast's segments closed).

## Proven

- `tests/unit/access-rules.test.ts`, `tests/unit/access-db.test.ts` (needs DATABASE_URL); six rules were broken on
  purpose and each broke a test.
- The two `/hls` blocks of the Caddyfile were run in `caddy:2-alpine` against the dev server: raw files of a sold
  stream 403, free 200, token folder 200, wrong token and HD on a free plan 403. The first matcher refused nothing;
  only this run showed it.

## Not proven, and limits

- No browser walk and no phone run: the screens are typechecked and built only.
- Closing and reopening files on real Spaces (ACL calls, signed links) has not run. A file that was public before
  can stay in the CDN cache until it expires.
- A buyer can pass their address on: it works while their session lives and somebody is playing it (or for 45
  minutes). Screen recording is untouched.
- A clip cut from a sold video has its address withheld; the clip file itself is still a public object.
- Refunds are by hand. A wrong-amount payment is logged `refund by hand` and grants nothing.
- Price comparisons (the R93 step used on Premium) are not on the buy block.

## Left on this machine

Docker image `caddy:2-alpine` (`docker rmi caddy:2-alpine`) and database `evotv_ppv` in `evotv_dev_db`
(`docker exec evotv_dev_db dropdb -U evotv evotv_ppv`), which this worktree's `.env.local` points at.
