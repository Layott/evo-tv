# Plan: apply the 22 December 2026 UI laws to the EVO TV websites

Owner, 22 December 2026: "can you apply all the new UI design laws and updates to the websites, you first let me know
what you'll do. can do it in a fresh session". Written at the end of the stream replays session; the fresh session
works it after the owner approves (or adjusts) this plan. Source of truth: `~/.claude/CLAUDE.md` (Ban 2, vibecoded
A, E, F, G) and `~/.claude/OWNER-RULES.md` section H (R90 to R99). Rollout file:
`projectsmanagement/docs/rollout-2026-12-22/ROLLOUT.md`, row 7 (W2 already done 22 Dec; W1, W3, W4, W5 open).

## Scope

- **evotv.co**: the Next.js app in `backend/` (public site, admin, API). Main target.
- **The app** (`EVOTV-app/`): same screens, so the same laws, by OTA (R24 parity). Its main checkout is on another
  session's branch `feature/app-client-telemetry` with uncommitted work: use a worktree off `dev`.
- **The marketing site** (`website/`, React + Vite): rule copies and the `badge-glow` fix only, unless the owner says
  it is still in use as a site.

## What gets done, in order (one branch and PR per step, each walked in Chrome desktop and 390x844)

1. **W1 rule copies.** Bring the design law copies in line with the source: `backend/CLAUDE.md`,
   `EVOTV-app/CLAUDE.md`, `website/.claude/CLAUDE.md` (Ban 2 with its "Allowed since 22 December 2026" block, live
   dot line, frosted line, motion line, G reviews line); `tasks/lessons.md` gets a dated line, history kept. Then the
   W1 finder from ROLLOUT.md must come back clean.
2. **Glow left in code.** `website/tailwind.config.js` `badge-glow` keyframe and animation (glow is still banned):
   replace with a flat badge; sweep backend and app for any other glow, shimmer or sparkle.
3. **Pulse and blur, allowed not required.** Only where it helps: the red LIVE dot pulses (off under
   `prefers-reduced-motion`); modals, sheets and the mobile menu get a backdrop blur. No redesign of approved screens.
4. **R92 sign-in.** `/login` and `/signup` become one screen: Google first, "Continue with email" behind one button,
   a "Last used" badge (only the method name stored on the device), Privacy and Terms under the buttons, coded
   errors, rate limit and bot check already on the endpoints verified. The app's login screen the same (Apple only
   when an iOS build exists; today it is Android only).
5. **R90 reviews, one Reviews model.** New `reviews` table and `lib/reviews/` service (target type and id, author,
   rating 1 to 5, text, status, created; average and count worked out once; hide not delete; report button; R69
   validation, R68 bot check, R59 rate limit, R58 only the author edits; audited admin moderation in Moderation).
   Section with a written empty state on every page that shows or sells something: show, episode, VOD, channel
   (stream page), event, shop product, and the Premium plan on `/upgrade`. `AggregateRating` JSON-LD only from
   stored reviews. App screens get the same section.
6. **R93 selling ladder** on `/upgrade`, the Premium paywall modal and shop checkout: an outcome headline, the price
   set against costs a Nigerian viewer already knows (real sourced prices in naira), reviews, the fears answered
   beside the button (cancel, refund, renewal reminder, promising only what a real job does), one big button
   repeated after each section. No 3-tier table; prices from the server.
7. **R91 interface laws** on every screen touched above: main action 44 px or more in thumb reach, one main action,
   taps answer under 400 ms (optimistic with rollback), tap timing recorded in the walk.

Each step: models rule (name the model first), audit rows for admin writes, `pnpm check`, SEO coverage, signed-out
and signed-in walks, then the ROLLOUT.md row 7 cell updated with the receipt line.

## Decisions to ask the owner (only these)

1. The real local prices to compare Premium against on `/upgrade` (for example a data bundle, a cinema ticket, a
   satellite TV month), or permission to source them and show the source.
2. Whether a renewal reminder email may be promised (it needs the job that sends it; build it, or leave the promise
   out).
3. Whether the `website/` marketing site is still live, or only the rule copies and glow fix go there.

## Still owed from 22 December (not part of this plan)

- A real broadcast on a channel other than the 24/7 one, to see a replay on evotv.co (`docs/RUNBOOK-stream-replays.md`).
- The app's replay and rewind screens walked on a phone.
