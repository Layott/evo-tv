"use client";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { MediaImage } from "@/components/ui/media-image";
import { Eye } from "@/components/icons";
import type { Stream, Game } from "@/lib/types";

interface LiveNowProps {
  streams: Stream[];
  games: Game[];
  loading: boolean;
}

function formatViewers(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function LiveBadge() {
  return (
    <span className="flex items-center gap-1 rounded-md bg-red-500/20 px-2 py-0.5 text-[10px] text-red-400">
      <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
      Live
    </span>
  );
}

function SkeletonCard() {
  return (
    <div className="space-y-2">
      <div className="aspect-video rounded-xl bg-card" />
      <div className="h-3 w-3/4 rounded bg-card" />
      <div className="h-3 w-1/2 rounded bg-card" />
    </div>
  );
}

export function LiveNow({ streams, games, loading }: LiveNowProps) {
  const gameMap = new Map(games.map((g) => [g.id, g]));
  const { multiStream } = useAuth();

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold tracking-tight">Live Now</h2>
        <div className="flex items-center gap-4">
          {multiStream && streams.length > 0 ? (
            <Button asChild className="h-11 px-5">
              <Link href="/multi-stream">Watch several</Link>
            </Button>
          ) : null}
          <Link
            href="/discover"
            className="text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            See all
          </Link>
        </div>
      </div>
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : streams.length === 0 ? (
        <div className="rounded-xl border border-border bg-card/60 p-6 text-center text-sm text-muted-foreground">
          No streams live right now. Check back soon.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {streams.map((s) => {
            const game = s.gameId ? gameMap.get(s.gameId) : undefined;
            return (
              <Link
                key={s.id}
                href={`/stream/${s.id}`}
                className="group overflow-hidden rounded-xl border border-border bg-card/60 transition-colors hover:bg-card"
              >
                <div className="relative aspect-video overflow-hidden">
                  <MediaImage
                    src={s.thumbnailUrl}
                    alt={s.title}
                    seed={s.id}
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute left-2 top-2">
                    <LiveBadge />
                  </div>
                  {typeof s.viewerCount === "number" ? (
                    <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-paper">
                      <Eye className="h-3 w-3" /> {formatViewers(s.viewerCount)}
                    </div>
                  ) : null}
                </div>
                <div className="space-y-1 p-3">
                  <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                    {s.title}
                  </h3>
                  <p className="text-xs text-muted-foreground">{s.streamerName}</p>
                  {game && (
                    <p className="text-[11px] text-sky-400">{game.shortName}</p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default LiveNow;
