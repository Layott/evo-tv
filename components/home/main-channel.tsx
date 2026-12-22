"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Radio, Lock } from "@/components/icons";

import { useAuth } from "@/components/providers";
import { VideoPlayer } from "@/components/stream/video-player";
import { ChannelBreaks } from "@/components/stream/channel-breaks";
import { FillerScreen } from "@/components/stream/filler-screen";
import { PollResultOverlay } from "@/components/stream/poll-result-overlay";
import { MediaImage } from "@/components/ui/media-image";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { hasCapability } from "@/lib/auth/capabilities";
import { decideFiller } from "@/lib/media/channel-filler";

/**
 * The flagship channel, fixed at the top of the site.
 *
 * EVO TV is a channel first and a catalogue second, so one broadcast owns the
 * prime position and stays there. It does not move down the page when
 * something else is live, and it does not disappear between broadcasts: a hero
 * that vanishes off air leaves a hole where the identity of the site should be.
 *
 * Off air it shows the poster and what is coming, which is what a visitor
 * actually needs at that moment. Not "nothing here", but "back at 20:00".
 *
 * The schedule sits directly beneath, because on a channel the two are one
 * thing: what is on, and what is next.
 */

interface EpgRow {
  id: string;
  title: string;
  subtitle: string;
  pillar: string;
  pillars?: string[];
  airsAt: string;
  durationMin: number;
  state: string;
  /** The show's poster, for the on-air cards that carry artwork. */
  thumbnailUrl?: string;
}

interface MainChannel {
  id: string;
  title: string;
  tagline: string;
  posterUrl: string;
  thumbnailUrl: string;
  isLive: boolean;
  hlsUrl: string;
  startedAt: string | null;
  requiresAuth?: boolean;
  isPremium?: boolean;
}

const TZ = "Africa/Lagos";

function clock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function MainChannelHero() {
  const { role } = useAuth();
  const signedIn = role !== "guest";
  const queryClient = useQueryClient();

  const { data, isPending } = useQuery({
    queryKey: ["channel", "main"],
    queryFn: async (): Promise<{
      channel: MainChannel | null;
      onNow: EpgRow | null;
      upNext: EpgRow[];
    }> => {
      const res = await fetch("/api/channel/main", { credentials: "include" });
      if (!res.ok) return { channel: null, onNow: null, upNext: [] };
      return res.json();
    },
    // The on-air programme changes on the hour; this keeps the strip honest
    // without the viewer reloading. Going live is handled by the subscription
    // below rather than by polling faster, so this only has to catch the slow
    // stuff: a schedule edit, or an event the socket missed.
    refetchInterval: 60_000,
  });

  /*
   * Come on air without a reload.
   *
   * Polling alone meant a viewer sitting on the home page watched an "Off air"
   * card through the first minute of a broadcast, then had to reload to see it,
   * which reads as a broken page when the show has visibly started.
   *
   * `on-publish` already emitted `stream:live-now` and nothing on the web was
   * listening. This subscribes to it and refetches, so the hero flips within a
   * second of the encoder connecting, and costs no requests while the channel
   * is quiet.
   *
   * The event is treated as a nudge, not as data: the refetch is what decides
   * what is on air, so there is one source of truth rather than a partial
   * object pushed down a pipe.
   */
  React.useEffect(() => {
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      return;
    }
    const source = new EventSource("/api/sse/channel");
    const nudge = (event: MessageEvent) => {
      // The opening frame only proves the connection is up; refetching on it
      // would fire a pointless request on every page load and every reconnect.
      if (typeof event.data === "string" && event.data.includes('"hello"')) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["channel", "main"] });
    };
    source.addEventListener("message", nudge);
    // A dropped connection is ordinary on mobile. EventSource reconnects by
    // itself, and the poll above is the floor if it never does, so this only
    // has to avoid logging noise.
    source.addEventListener("error", () => {});
    return () => {
      source.removeEventListener("message", nudge);
      source.close();
    };
  }, [queryClient]);

  if (isPending) {
    return <div className="mb-8 aspect-video w-full rounded-2xl bg-card" />;
  }

  const channel = data?.channel ?? null;
  const onNow = data?.onNow ?? null;
  const upNext = data?.upNext ?? [];

  /*
   * One rule for every surface (lib/media/channel-filler.ts): the channel's own
   * off-air loop plays whenever there is no playable video, for every viewer.
   * No main channel at all is one of those cases, so the block always renders;
   * a hero that returns null leaves the home page blank, which is how it was
   * reported ("nothing is playing or showing").
   */
  const decision = decideFiller({ channel, signedIn });
  const canManage = hasCapability(role, "broadcast");
  const heading = channel?.title ?? "EVO TV";
  // Stream pages are addressed by id everywhere (the route, chat, polls and
  // heartbeat all key on it), same as every other link to /stream.
  const streamHref = channel ? `/stream/${channel.id}` : null;

  const gateCard = (
    <div className="flex flex-col items-center gap-3 text-center">
      <Lock className="size-6 text-foreground/80" />
      <p className="text-lg font-semibold text-foreground">
        Live now. Sign in to watch.
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Button asChild className="bg-sky-600 hover:bg-sky-500">
          <Link href="/login?next=/home">Sign in</Link>
        </Button>
        <Button
          asChild
          variant="outline"
          className="bg-card text-foreground hover:bg-accent"
        >
          <Link href="/signup?next=/home">Create an account</Link>
        </Button>
      </div>
    </div>
  );

  return (
    <section className="mb-10">
      <div className="overflow-hidden rounded-2xl bg-background">
        {channel && !decision.filler ? (
          // The channel is the one surface with breaks, an on-air card and
          // filler. Everything else on the site is a video page.
          <ChannelBreaks
            streamId={channel.id}
            /*
             * Everything the on-air cards need, from the schedule the guide
             * already read. Nothing is written per show: a programme added this
             * afternoon appears tonight with nothing redrawn.
             */
            nowNext={{
              now: onNow
                ? {
                    title: onNow.title,
                    subtitle: onNow.subtitle,
                    startsAt: onNow.airsAt,
                    durationMin: onNow.durationMin,
                  }
                : null,
              next: upNext[0]
                ? {
                    title: upNext[0].title,
                    startLabel: clock(upNext[0].airsAt),
                    airsAt: upNext[0].airsAt,
                    subtitle: upNext[0].subtitle,
                    durationMin: upNext[0].durationMin,
                    pillar: upNext[0].pillar,
                    pillars: upNext[0].pillars,
                    posterUrl: upNext[0].thumbnailUrl || undefined,
                  }
                : null,
              lineup: upNext.slice(0, 4).map((row) => ({
                startLabel: clock(row.airsAt),
                title: row.title,
              })),
            }}
          >
            {/* The poll result takes the picture here as well as on the watch
                page: most viewers meet the channel on the home page. */}
            <PollResultOverlay streamId={channel.id} />
            <VideoPlayer
              src={channel.hlsUrl}
              poster={channel.thumbnailUrl || channel.posterUrl}
              autoPlay
              isLive
              mediaId={channel.id}
              premium={channel.isPremium}
            />
          </ChannelBreaks>
        ) : (
          /*
           * No playable video: the filler loops, for everyone. A live stream
           * that needs an account keeps its sign-in card, drawn over the loop
           * rather than instead of it. With no creative, or one that will not
           * play, the poster card below is the fallback.
           */
          <FillerScreen overlay={decision.signInGate ? gateCard : undefined}>
            <div className="relative flex aspect-video w-full items-center justify-center">
              {channel ? (
                <MediaImage
                  src={channel.posterUrl || channel.thumbnailUrl}
                  alt=""
                  seed={channel.id}
                  className="absolute inset-0 h-full w-full object-cover opacity-40"
                />
              ) : null}
              <div className="relative flex flex-col items-center gap-3 px-6 text-center">
                {decision.signInGate ? (
                  gateCard
                ) : (
                  <>
                    <p className="text-sm font-medium text-muted-foreground">
                      Off air
                    </p>
                    {upNext[0] ? (
                      <p className="text-lg font-semibold text-foreground">
                        Back at {clock(upNext[0].airsAt)} with {upNext[0].title}
                      </p>
                    ) : (
                      <p className="text-lg font-semibold text-foreground">
                        {heading}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          </FillerScreen>
        )}
      </div>

      {/* Staff only: say why the hero is running on the filler. */}
      {!channel && canManage ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              No main channel set
            </p>
            <p className="text-sm text-muted-foreground">
              Viewers see the filler. Mark a stream as the main channel in Admin
              to give it this position.
            </p>
          </div>
          <Button asChild className="bg-sky-600 hover:bg-sky-500">
            <Link href="/admin/streams">Open Streams</Link>
          </Button>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
            {channel?.isLive && decision.reason !== "no-source" ? (
              <span className="inline-flex items-center gap-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                <Radio className="size-3" />
                Live
              </span>
            ) : null}
            {streamHref ? (
              <Link href={streamHref} className="hover:underline">
                {onNow?.title ?? heading}
              </Link>
            ) : (
              onNow?.title ?? heading
            )}
          </h2>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            {onNow?.subtitle || channel?.tagline || "The EVO TV channel"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {streamHref ? (
            // The full stream page: chat, polls, shop. Signed-out visitors
            // land there too and meet its own sign-in gate.
            <Button
              asChild
              className="h-11 min-w-44 bg-sky-600 px-5 text-base hover:bg-sky-500"
            >
              <Link href={streamHref}>Watch with chat</Link>
            </Button>
          ) : null}
          <Link
            href="/schedule"
            className="shrink-0 py-3 text-sm font-medium text-sky-400 hover:text-sky-300"
          >
            Full schedule
          </Link>
        </div>
      </div>

      {/* What is next, on the channel it belongs to. */}
      {/*
        The first row is what comes on when this programme ends, and nothing on
        the list said so: three times and three titles read as a list, not as a
        queue, so a viewer had to compare the clock against the current time to
        work out which one was imminent.

        The rows are ordered by airtime, so index 0 is the answer.
      */}
      {upNext.length > 0 ? (
        <ul className="mt-4 space-y-0.5">
          {upNext.map((row, i) => (
            <li
              key={row.id}
              className={cn(
                "flex items-baseline gap-4 px-4 py-3",
                // Fill, not a rule between rows. The first row sits one step
                // brighter so the queue reads top-down without a line.
                i === 0 ? "rounded-xl bg-card" : "rounded-xl bg-card/40",
              )}
            >
              <span className="w-12 shrink-0 font-mono text-sm tabular-nums text-muted-foreground">
                {clock(row.airsAt)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">
                  {row.title}
                </span>
                {row.subtitle ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {row.subtitle}
                  </span>
                ) : null}
              </span>
              {i === 0 ? (
                <span className="shrink-0 rounded-md bg-sky-400/20 px-2 py-1 text-xs font-medium text-sky-300">
                  Up next
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
