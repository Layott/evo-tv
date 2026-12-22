# Plan: the programme list becomes shows (inbox 85, 22 December 2026)

Owner, in session: "The videos list is what I am saying we should add as shows to the website".

## What is there today (read on production, read only, 22 December 2026)

- `shows`: 5 rows, all the old mock shows, deleted 10 June 2026. The catalogue at /shows says "Nothing in the
  catalogue yet."
- `playout_media_files`: 139 files in one folder (MAINSTREAM) on the 24/7 channel, none mapped to a show. They are
  pre-cut slot blocks (A01 to G24, 30, 60, 90, 120, 150 or 330 minutes), named "<slot> (<programme>)".
- `playout_schedule_items`: 559 live rows, 443 still to air (to 22 March 2027). Every title is the raw file name,
  so the public guide on evotv.co and the app reads "C06 (EAFC WITH GREED)".
- `epg_slots`: empty. `vods`: 0. The video files live on the office PC only; nothing is on the server to play on
  demand.
- Art in the repo (`public/shows/`, `lib/epg/artwork.ts`): posters for Otaku & Chillz, Sucre's Space and HYP Take a
  Seat: Confessionals; trailers for Otaku & Chillz and Sucre's Space. No other show art anywhere.
- April EPG PDF: titles and parental ratings (16 or 18) per slot; its Synopsis column is empty.

## Model gaps found (fixed in the same change, R27)

1. The guide copies the title the playout pushed. It should ask the show: a programme whose file is mapped to a
   show shows the show's title and links to its page; rename the show and every guide row follows. Unmapped files
   keep their title with the slot code taken off ("C06 (EAFC WITH GREED)" -> "EAFC WITH GREED").
2. A show's status (`lib/api/show-state.ts`) counts episodes and the old weekly grid only. A show on the 24/7
   published schedule says "Coming soon". Add: a programme on the main channel's published schedule in the next
   14 days whose file maps to the show -> airing ("On the channel").
3. The show page's "On the schedule" list matches by title text. Match by the show the file is mapped to.

## The shows (owner answers 22 December 2026: plain lines by me, M-Pro League one show in Season 1, E Soccer League its own show, the four not airing as Coming soon)

Ratings from the April EPG (16 = teen, 18 = mature; a show rated 18 in any slot of its own is mature). Lines are
plain facts only; the ones marked "needs a real line" say nothing beyond the name because nothing else is known.

| Show | Slug | Pillar | Rating | Files | Synopsis |
|---|---|---|---|---|---|
| Timmyggz: Elite Plays Live | timmyggz-elite-plays-live | Esports | mature | 12 | Live gameplay streams from Timmyggz. |
| NoBoneZ: Clutch Mode Activated | nobonez-clutch-mode-activated | Esports | teen | 10 | Gameplay streams from NoBoneZ. |
| LifeofDemax | lifeofdemax | Esports | mature | 8 | Streams from LifeofDemax. |
| OgTegs: OG Vibes & Victory Runs | ogtegs-og-vibes-and-victory-runs | Esports | mature | 8 | Gameplay streams from OgTegs. |
| EAFC With Greed | eafc-with-greed | Esports | teen | 19 | EA Sports FC with Greed. |
| Apex Legends | apex-legends | Esports | teen | 14 | Apex Legends gameplay. |
| VGA Show | vga-show | Esports | teen | 13 | The VGA Show. (needs a real line) |
| The Motherland Gaming | the-motherland-gaming | Esports | teen | 8 | Gaming from The Motherland Gaming. (needs a real line) |
| Need for Speed | need-for-speed | Esports | teen | 4 | Need for Speed racing gameplay. |
| Ghost of Tsushima | ghost-of-tsushima | Esports | teen | 4 | Ghost of Tsushima gameplay. |
| WREE | wree | Esports | teen | 2 | WREE. (needs a real line) |
| M-Pro League | m-pro-league | Esports | teen | 23, all in Season 1 | Season 1 of the M-Pro League: Call of Duty: Mobile matchdays 2 to 7, and the Free Fire play-ins (groups A, B and C) and last chance qualifier (groups A and B). |
| Fist of Fury | fist-of-fury | Esports | teen | 2 | Fist of Fury 25. (needs a real line) |
| E Soccer League | e-soccer-league | Esports | teen | 0 | E Soccer League matches. |
| Otaku & Chillz | otaku-and-chillz | Anime | teen | 6 | An anime podcast with Cyan: reviews and talk. Episodes include reviews of Sword of the Stranger and Takopi's Original Sin, and Anime Talk. |
| Uncut & Uncensored | uncut-and-uncensored | Lifestyle | mature | 6 | A talk podcast. Episodes include Sugar Dating and Feminism. |
| Sucre's Space | sucres-space | Lifestyle | teen | 0 | A podcast from Sucre (@sucresspace). |
| Open Chair | open-chair | Lifestyle | teen | 0 | A podcast in the form of a therapy session. |
| Guess the Liar | guess-the-liar | Lifestyle | teen | 0 | A podcast. (needs a real line) |

Slugs follow the new rule (apostrophe dropped, "&" as "and"), so Otaku & Chillz and Sucre's Space land on the
addresses the artwork registry already published. That is why the shows are created after #361 is live.

## Steps

1. Branch `feature/shows-from-library` (backend). Model fixes 1 to 3 with unit tests proven both ways; app reads
   the same API so it follows without a release (check the app's guide and show screens).
2. Shows created through the admin API (audited, as the signed-in head admin), files mapped through
   `PATCH /api/admin/playout-library` in one call. No episodes from slot blocks: they are repeat airings, not
   episodes, and nothing is on the server to watch.
3. Walk in Chrome, desktop and 390x844: /shows, each show page (On the schedule, reviews section, no sideways
   scroll), /schedule and the home guide titles, the app's show screen.
4. PR to dev, then staging and main on the owner's word. Handover, inbox, work log, memory.
