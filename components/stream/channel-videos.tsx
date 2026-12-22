"use client";

import { StatusChip } from "@/components/ui/status-chip";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import type { Vod } from "@/lib/types";
import { MediaImage } from "@/components/ui/media-image";
import { Button } from "@/components/ui/button";
import { getChannelVideos } from "@/lib/client";

/**
 * A channel's library, the way a YouTube channel shows it (owner, 22 December 2026): its past broadcasts, then
 * the videos filed under it. Both newest first.
 *
 * A replay appears a minute or so after a broadcast ends, so while one has just ended this asks again every
 * 20 seconds until it is there; otherwise once a minute. Nobody has to reload to see it.
 */

const RECENT_END_MS = 10 * 60_000;

function duration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

function aired(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

export function vodHref(v: Pick<Vod, "id" | "slug">): string {
  return `/vod/${v.slug ?? v.id}`;
}

export function useChannelVideos(streamId: string, opts: { isLive: boolean; endedAt: string | null }) {
  const justEnded =
    !opts.isLive && opts.endedAt != null && Date.now() - new Date(opts.endedAt).getTime() < RECENT_END_MS;
  return useQuery({
    // On air and off air are different answers: the moment a broadcast ends, ask again.
    queryKey: ["stream", streamId, "videos", opts.isLive, opts.endedAt],
    queryFn: () => getChannelVideos(streamId),
    // The page passes the stream's id once it has loaded it; the address may be a slug.
    enabled: Boolean(streamId),
    refetchInterval: justEnded ? 20_000 : 60_000,
  });
}

function VideoGrid({ vods }: { vods: Vod[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
      {vods.map((v) => (
        <Link key={v.id} href={vodHref(v)} className="group min-w-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
          <div className="relative aspect-video overflow-hidden rounded-lg bg-card">
            <MediaImage src={v.thumbnailUrl} alt="" seed={v.id} className="absolute inset-0 size-full object-cover" />
            <span className="absolute bottom-1.5 right-1.5 rounded bg-black px-1.5 py-0.5 font-mono text-[11px] text-white">
              {duration(v.durationSec)}
            </span>
          </div>
          <h3 className="mt-2 line-clamp-2 text-sm font-medium text-foreground group-hover:text-sky-300">{v.title}</h3>
          <div className="mt-0.5 flex items-center gap-2">
            <p className="text-xs text-muted-foreground">{aired(v.publishedAt)}</p>
            {/* Off the picture and solid, never a tinted chip over the video (owner, 22 Dec 2026). */}
            {v.isPremium ? <StatusChip>Premium</StatusChip> : null}
          </div>
        </Link>
      ))}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4" aria-hidden>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i}>
          <div className="aspect-video rounded-lg bg-card" />
          <div className="mt-2 h-4 w-3/4 rounded bg-card" />
        </div>
      ))}
    </div>
  );
}

export function ChannelVideos({
  streamId,
  isLive,
  endedAt,
  recorded,
}: {
  streamId: string;
  isLive: boolean;
  endedAt: string | null;
  /** False for the 24/7 channel, which is never recorded, so it has no Past broadcasts to show. */
  recorded: boolean;
}) {
  const q = useChannelVideos(streamId, { isLive, endedAt });

  if (q.isError) {
    return (
      <section className="space-y-2">
        <p className="text-sm text-muted-foreground">This channel&apos;s videos could not be loaded.</p>
        <Button type="button" size="sm" variant="secondary" onClick={() => void q.refetch()}>
          Try again
        </Button>
      </section>
    );
  }

  const replays = q.data?.replays ?? [];
  const uploads = q.data?.uploads ?? [];

  return (
    <div className="space-y-8">
      {recorded ? (
        <section aria-labelledby="past-broadcasts">
          <h2 id="past-broadcasts" className="mb-3 text-lg font-semibold text-foreground">
            Past broadcasts
          </h2>
          {q.isLoading ? (
            <Skeleton />
          ) : replays.length > 0 ? (
            <VideoGrid vods={replays} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {isLive
                ? "This broadcast will be here in full shortly after it ends."
                : "No past broadcasts yet. When this channel finishes a broadcast, the whole of it appears here."}
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="channel-uploads">
        <h2 id="channel-uploads" className="mb-3 text-lg font-semibold text-foreground">
          Videos
        </h2>
        {q.isLoading ? (
          <Skeleton />
        ) : uploads.length > 0 ? (
          <VideoGrid vods={uploads} />
        ) : (
          <p className="text-sm text-muted-foreground">No videos on this channel yet.</p>
        )}
      </section>
    </div>
  );
}
