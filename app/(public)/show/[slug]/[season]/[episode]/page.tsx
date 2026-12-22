import type { Metadata } from "next";
import { JsonLd, breadcrumbs, tvEpisode, withReviews } from "@/lib/seo/json-ld";
import { ReviewsSection } from "@/components/reviews/reviews-section";
import { getReviewPage, reviewsForSeo } from "@/lib/reviews/service";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MediaImage } from "@/components/ui/media-image";

import {
  getShowBySlug,
  getEpisodeByLookup,
  listSeasonsForShow,
  listEpisodesForSeason,
} from "@/lib/api/shows";
import { getCurrentUser } from "@/lib/auth/guards";
import { resolveViewer, stripEpisodePlayback, type EpisodeLock } from "@/lib/api/playback";
import { VideoPlayer } from "@/components/stream/video-player";
import { LocalTime } from "@/components/ui/local-time";
import { WatchTogetherButton } from "@/components/parties/watch-together-button";
import { BackButton } from "@/components/shell/back-button";
import { BuyAccess, LockedForSale } from "@/components/access/buy-access";

/**
 * One episode, at the address the schedule has been pointing at all along.
 *
 * `lib/api/schedule.ts` has been emitting `/show/<slug>/<season>/<episode>`
 * links since episodes could be scheduled, and that route did not exist: every
 * scheduled episode on the site linked to a 404.
 *
 * Access is decided on the server by `stripEpisodePlayback`, the same answer the
 * app gets from the season list. Watching needs an account; an episode that has
 * aired but is not yet released plays for a paid viewer and shows everyone else
 * the date it opens.
 */

/**
 * Dynamic, because the build must not touch the database.
 *
 * Known and shared with the show page above it: a missing episode renders the
 * not-found page with a **200** status rather than a 404. Tried and did not
 * fix it: calling `notFound()` from `generateMetadata` first, and swapping
 * `force-dynamic` for `connection()`. Something above the page commits the
 * response before the body runs. A human sees the right page; a crawler reads
 * a soft 404.
 */
export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ slug: string; season: string; episode: string }>;
}

function parseNumber(value: string): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function generateMetadata({ params }: RouteParams): Promise<Metadata> {
  const { slug, season, episode } = await params;
  const show = await getShowBySlug(slug);
  const s = parseNumber(season);
  const e = parseNumber(episode);
  // `notFound()` here rather than a fallback title. Metadata resolves first and
  // returning normally commits a 200, so the page's own `notFound()` then
  // renders the not-found page with a 200 status: the soft 404 that search
  // engines treat as a duplicate of every other one. Same trap as the show
  // page above it.
  if (!show || s === null || e === null) notFound();
  const ep = await getEpisodeByLookup(show.id, s, e);
  if (!ep) notFound();
  const description =
    ep.synopsis ||
    show.synopsis ||
    `${show.title}, season ${s}, episode ${e} on EVO TV.`;
  const canonical = `/show/${show.slug}/${s}/${e}`;

  return {
    title: `${show.title}, S${s}E${e}: ${ep.title}`,
    description,
    // Without this an episode reached with a tracking parameter counts as a
    // second page, and the two split whatever the episode would have ranked
    // for. Episodes are the pages most often shared with one attached.
    alternates: { canonical },
    openGraph: {
      title: `${show.title}, S${s}E${e}: ${ep.title}`,
      description,
      url: canonical,
      type: "video.episode",
      images: ep.thumbnailUrl ? [{ url: ep.thumbnailUrl, alt: ep.title }] : [],
    },
    twitter: {
      card: "summary_large_image",
      title: `${show.title}, S${s}E${e}: ${ep.title}`,
      description,
      images: ep.thumbnailUrl ? [ep.thumbnailUrl] : [],
    },
  };
}

export default async function EpisodePage({ params }: RouteParams) {
  const { slug, season, episode } = await params;
  const seasonNumber = parseNumber(season);
  const episodeNumber = parseNumber(episode);
  if (seasonNumber === null || episodeNumber === null) notFound();

  const show = await getShowBySlug(slug);
  if (!show) notFound();

  const ep = await getEpisodeByLookup(show.id, seasonNumber, episodeNumber);
  if (!ep) notFound();

  const user = await getCurrentUser();
  const playable = stripEpisodePlayback(ep, show, await resolveViewer());
  // A failed reviews read leaves the section to load itself; it never takes the episode down.
  const reviewPage = await getReviewPage({
    targetType: "episode",
    targetId: ep.id,
    viewerId: user?.id ?? null,
  }).catch(() => undefined);
  const seoReviews = await reviewsForSeo("episode", ep.id);

  const seasons = await listSeasonsForShow(show.id);
  const thisSeason = seasons.find((s) => s.seasonNumber === seasonNumber);
  const siblings = thisSeason ? await listEpisodesForSeason(thisSeason.id) : [];

  const episodePath = `/show/${show.slug}/${seasonNumber}/${episodeNumber}`;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:py-8">
      {/*
        The episode, described for a machine, and tied back to its series.

        The visible breadcrumb below says the same thing to a reader; this says
        it to a crawler, which is what puts "Shows > Title > Episode" under the
        result instead of a bare URL.
      */}
      <JsonLd
        data={[
          withReviews(
            tvEpisode({
              name: ep.title,
              description: ep.synopsis,
              path: episodePath,
              image: ep.thumbnailUrl,
              episodeNumber: ep.episodeNumber,
              seasonNumber: ep.seasonNumber,
              seriesName: show.title,
              seriesPath: `/show/${show.slug}`,
              duration: ep.runtimeSec,
              released: ep.releasedAt,
            }),
            seoReviews,
          ),
          breadcrumbs([
            { name: "EVO TV", path: "/" },
            { name: "Shows", path: "/shows" },
            { name: show.title, path: `/show/${show.slug}` },
            { name: ep.title, path: episodePath },
          ]),
        ]}
      />
      <BackButton fallbackHref={`/show/${show.slug}`} />

      <nav className="mt-4 text-xs text-muted-foreground">
        <Link href="/shows" className="hover:text-foreground">
          Shows
        </Link>
        {" / "}
        <Link href={`/show/${show.slug}`} className="hover:text-foreground">
          {show.title}
        </Link>
        {` / Season ${seasonNumber}`}
      </nav>

        <div className="mt-4 overflow-hidden rounded-2xl border border-border bg-black">
          {playable.requiresPurchase && !playable.requiresAuth ? (
            <LockedForSale poster={ep.thumbnailUrl || show.heroUrl || show.posterUrl} />
          ) : playable.hlsUrl ? (
            <VideoPlayer
              analytics={{ type: "episode", id: ep.id }}
              src={playable.hlsUrl}
              poster={ep.thumbnailUrl || show.heroUrl}
              mediaId={ep.id}
              // Early access is a paid window, so it is treated as premium until the release date.
              premium={(ep.isPremium ?? show.isPremium) || Date.parse(ep.releasedAt ?? "") > Date.now()}
            />
          ) : (
            <LockedFrame
              posterUrl={ep.thumbnailUrl || show.heroUrl || show.posterUrl}
              lock={playable}
              hasVideo={Boolean(ep.hlsUrl)}
            />
          )}
        </div>

        <div className="mt-4 empty:hidden">
          <BuyAccess itemType="episode" itemId={ep.id} title={ep.title} />
        </div>

        <header className="mt-6">
          <p className="text-xs font-semibold text-sky-400">
            Season {seasonNumber}, episode {episodeNumber}
          </p>
          <h1 className="mt-1 text-2xl font-bold text-foreground sm:text-3xl">
            {ep.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {show.title}
            {ep.runtimeSec > 0 ? ` · ${Math.round(ep.runtimeSec / 60)} min` : ""}
            {ep.premiereAt ? (
              <>
                {" · aired "}
                <LocalTime iso={ep.premiereAt} />
              </>
            ) : null}
          </p>
          {ep.synopsis ? (
            <p className="mt-3 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
              {ep.synopsis}
            </p>
          ) : null}
          {playable.hlsUrl ? (
            <div className="mt-4">
              <WatchTogetherButton targetType="episode" targetId={ep.id} />
            </div>
          ) : null}
        </header>

        <ReviewsSection targetType="episode" targetId={ep.id} initial={reviewPage} />

        {siblings.length > 1 ? (
          <section className="mt-10">
            <h2 className="text-lg font-semibold text-foreground">
              More of season {seasonNumber}
            </h2>
            <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {siblings.map((sib) => {
                const current = sib.id === ep.id;
                return (
                  <li key={sib.id}>
                    <Link
                      href={`/show/${show.slug}/${seasonNumber}/${sib.episodeNumber}`}
                      className={[
                        "flex items-baseline gap-4 px-4 py-3 transition-colors",
                        current
                          ? "bg-background/40 text-sky-400"
                          : "hover:bg-background/40",
                      ].join(" ")}
                      aria-current={current ? "page" : undefined}
                    >
                      <span className="w-6 shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                        {sib.episodeNumber}
                      </span>
                      <span className="min-w-0 flex-1 text-sm font-medium">
                        {sib.title}
                      </span>
                      {sib.runtimeSec > 0 ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {Math.round(sib.runtimeSec / 60)} min
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
    </div>
  );
}

/**
 * What stands in for the player when this viewer cannot watch.
 *
 * Says which of the reasons it is, in words, with the date where a date
 * is the answer. "Unavailable" tells somebody nothing and reads as a fault.
 */
function LockedFrame({
  posterUrl,
  lock,
  hasVideo,
}: {
  posterUrl: string;
  lock: EpisodeLock;
  hasVideo: boolean;
}) {
  const paid = Boolean(lock.requiresPremium);
  const copy =
    !hasVideo
      ? { title: "Not up yet", body: "This episode has no video on it yet." }
      : lock.comingSoon
        ? { title: "Has not aired", body: "It airs on the channel first. Nobody has it early." }
        : lock.requiresAuth
          ? { title: "Sign in to watch", body: "Watching on EVO TV needs a free account." }
          : lock.availableAt
            ? { title: "Early on a subscription", body: "It has aired and is not on demand for everyone yet." }
            : {
                title: "Part of a paid show",
                body: "A subscription opens this episode and everything else behind it.",
              };

  return (
    <div className="relative flex aspect-video w-full items-center justify-center">
      {posterUrl ? (
        <MediaImage src={posterUrl} alt="" className="absolute inset-0 size-full object-cover opacity-25" />
      ) : null}
      <div className="relative z-10 max-w-[38ch] px-6 text-center">
        <p className="text-lg font-semibold text-white">{copy.title}</p>
        <p className="mt-2 text-[0.92rem] text-white/70">{copy.body}</p>
        {lock.availableAt ? (
          <p className="mt-2 text-[0.92rem] text-white/70">
            Opens <LocalTime iso={lock.availableAt} />.
          </p>
        ) : null}
        {hasVideo && lock.requiresAuth ? (
          <Link
            href="/login"
            className="mt-5 inline-block rounded-lg bg-sky-500 px-4 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sky-400"
          >
            Sign in
          </Link>
        ) : null}
        {paid ? (
          <Link
            href="/upgrade"
            className="mt-5 inline-flex min-h-12 items-center rounded-lg bg-sky-500 px-6 text-sm font-semibold text-ink transition-colors hover:bg-sky-400"
          >
            See the plans
          </Link>
        ) : null}
      </div>
    </div>
  );
}
