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

## The shows (proposed; titles as the April EPG prints them)

| Show | Pillar | Rating | Files on the channel | Notes |
|---|---|---|---|---|
| Timmyggz: Elite Plays Live | Esports | 18 (mature) | 12 | streamer |
| NoBoneZ: Clutch Mode Activated | Esports | 16 (teen) | 10 | streamer |
| LifeofDemax | Esports | 16 | 8 | streamer (PDF "Deamax") |
| OgTegs: OG Vibes & Victory Runs | Esports | 16 | 8 | streamer |
| EAFC With Greed | Esports | 16 | 19 | |
| Apex Legends | Esports | 16 | 14 | |
| VGA Show | Esports | 16 | 13 | |
| The Motherland Gaming | Esports | 16 | 8 | |
| Need for Speed | Esports | 16 | 4 | |
| Ghost of Tsushima | Esports | 16 | 4 | |
| WREE | Esports | 16 | 2 | |
| M-Pro League | Esports | 16 | 22 | CODM matchdays 2 to 7, Free Fire play-ins and LCQ |
| Fist of Fury | Esports | 16 | 2 | "Fist of Fury 25" |
| E Soccer League | Esports | 16 | 0 | on the July list, not loaded |
| Otaku & Chillz | Anime | 16 | 6 | poster + trailer; episodes: Sword of the Stranger review, Anime Talk, Takopi's Original Sin review |
| Uncut & Uncensored | Lifestyle | 18 | 6 | episodes: Sugar Dating, Feminism |
| Sucre's Space | Lifestyle | 16 | 0 | poster + trailer; in editing in July |
| Open Chair | Lifestyle | 16 | 0 | therapy session; under review in July |
| Guess the Liar | Lifestyle | 16 | 0 | in editing in July |

Questions for the owner: synopses, art, the M-Pro League and E Soccer League merges, and whether the four not yet on
the channel go up now as "Coming soon".

## Steps

1. Branch `feature/shows-from-library` (backend). Model fixes 1 to 3 with unit tests proven both ways; app reads
   the same API so it follows without a release (check the app's guide and show screens).
2. Shows created through the admin API (audited, as the signed-in head admin), files mapped through
   `PATCH /api/admin/playout-library` in one call. No episodes from slot blocks: they are repeat airings, not
   episodes, and nothing is on the server to watch.
3. Walk in Chrome, desktop and 390x844: /shows, each show page (On the schedule, reviews section, no sideways
   scroll), /schedule and the home guide titles, the app's show screen.
4. PR to dev, then staging and main on the owner's word. Handover, inbox, work log, memory.
