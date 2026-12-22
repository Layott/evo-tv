"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/ui/media-image";
import { Skeleton } from "@/components/ui/skeleton";
import { WatchTogetherButton } from "@/components/parties/watch-together-button";
import { listLiveStreams, listVods } from "@/lib/client";
import { fetchMyParties } from "@/lib/parties/client";
import { partyPath, type TargetType } from "@/lib/parties/model";

/** Your open parties, and the things you can start one on. */
export default function WatchPartiesPage() {
  const { user, ready } = useAuth();
  const mine = useQuery({ queryKey: ["parties", user?.id ?? null], queryFn: fetchMyParties, enabled: Boolean(user) });
  const live = useQuery({ queryKey: ["parties", "live"], queryFn: () => listLiveStreams(), enabled: Boolean(user) });
  const videos = useQuery({ queryKey: ["parties", "videos"], queryFn: () => listVods({ limit: 8 }), enabled: Boolean(user) });

  const choices: Array<{ type: TargetType; id: string; title: string; thumb: string; note: string }> = [
    ...(live.data ?? [])
      .filter((s) => s.isLive)
      .map((s) => ({ type: "stream" as const, id: s.id, title: s.title, thumb: s.thumbnailUrl, note: "Live now" })),
    ...(videos.data ?? []).map((v) => ({
      type: "vod" as const,
      id: v.id,
      title: v.title,
      thumb: v.thumbnailUrl,
      note: v.isPremium ? "Video, premium" : "Video",
    })),
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold">Watch parties</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Watch a broadcast, video or episode with up to 20 people, in step, with a chat beside it.
      </p>

      {ready && !user ? (
        <Button asChild className="mt-6 h-12 w-full">
          <Link href="/login?next=/watch-parties">Sign in to see your parties</Link>
        </Button>
      ) : (
        <>
          <h2 className="mt-8 text-lg font-semibold">Your parties</h2>
          {mine.isError ? (
            <div className="mt-3 rounded-xl bg-card p-4 text-sm">
              Your parties did not load.
              <Button variant="secondary" className="ml-3 h-11" onClick={() => mine.refetch()}>
                Try again
              </Button>
            </div>
          ) : !mine.data ? (
            <Skeleton className="mt-3 h-20 w-full rounded-xl" />
          ) : mine.data.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              You are not in a party. Start one below, or open an invite link a friend sent you.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {mine.data.map((p) => (
                <li key={p.token}>
                  <Link href={partyPath(p.token)} className="flex items-center gap-3 rounded-xl bg-card p-3 hover:bg-accent">
                    <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
                      {p.thumbnailUrl ? (
                        <MediaImage src={p.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover" />
                      ) : null}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{p.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {p.isHost ? "You are hosting" : `Hosted by ${p.hostName}`}, {p.memberCount} watching
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <h2 className="mt-10 text-lg font-semibold">Start one</h2>
          {live.isPending || videos.isPending ? (
            <Skeleton className="mt-3 h-20 w-full rounded-xl" />
          ) : choices.length === 0 && (live.isError || videos.isError) ? (
            <div className="mt-3 rounded-xl bg-card p-4 text-sm">
              The list did not load.
              <Button
                variant="secondary"
                className="ml-3 h-11"
                onClick={() => {
                  void live.refetch();
                  void videos.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          ) : choices.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Nothing is live and there are no videos yet. Episodes have a Watch together button on their own page.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {choices.map((c) => (
                <li key={`${c.type}:${c.id}`} className="flex flex-wrap items-center gap-3 rounded-xl bg-card p-3">
                  <span className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {c.thumb ? (
                      <MediaImage src={c.thumb} alt="" className="absolute inset-0 size-full object-cover" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{c.title}</span>
                    <span className="block text-sm text-muted-foreground">{c.note}</span>
                  </span>
                  <WatchTogetherButton targetType={c.type} targetId={c.id} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
