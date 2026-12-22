"use client";

import * as React from "react";
import Link from "next/link";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";

import { TilePlayer } from "@/components/multi-stream/tile-player";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/ui/media-image";
import { Maximize, Minimize, Plus, Volume2, VolumeX, X } from "@/components/icons";
import { apiGet } from "@/lib/client/_fetch";
import {
  addStream,
  bringIn,
  clampLayout,
  EMPTY_LAYOUT,
  giveSound,
  isFocused,
  isMuted,
  removeStream,
  restoreLayout,
  serializeLayout,
  swapStream,
  toggleBig,
  type Layout,
} from "@/lib/multi-stream/layout";
import { dataNote, type DeviceClass } from "@/lib/multi-stream/rules";
import type { MultiStreamHome, Tile } from "@/lib/multi-stream/types";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "evotv.multiStream";
const REFRESH_MS = 30_000;

/** Null until the screen has been measured, so nothing is trimmed to the phone limit by mistake. */
function useDeviceClass(): DeviceClass | null {
  const [device, setDevice] = React.useState<DeviceClass | null>(null);
  React.useEffect(() => {
    const wide = window.matchMedia("(min-width: 768px) and (min-height: 500px)");
    const apply = () => setDevice(wide.matches ? "desktop" : "phone");
    apply();
    wide.addEventListener("change", apply);
    return () => wide.removeEventListener("change", apply);
  }, []);
  return device;
}

export function MultiStreamView() {
  const client = useQueryClient();
  const device = useDeviceClass();

  const home = useQuery({
    queryKey: ["multi-stream", "home"],
    queryFn: async () => (await apiGet<{ data: MultiStreamHome }>("/api/multi-stream"))!.data,
    refetchInterval: REFRESH_MS,
  });
  const access = home.data?.access;
  const limit = device ? (home.data?.limits[device] ?? 0) : 0;

  // A stream going on or off air shows here without a refresh.
  React.useEffect(() => {
    if (!access?.allowed || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/sse/channel");
    source.addEventListener("message", (event) => {
      if (typeof event.data === "string" && event.data.includes('"hello"')) return;
      void client.invalidateQueries({ queryKey: ["multi-stream"] });
    });
    return () => source.close();
  }, [access?.allowed, client]);

  const [layout, setLayout] = React.useState<Layout>(EMPTY_LAYOUT);
  const [restored, setRestored] = React.useState(false);
  const [swapping, setSwapping] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (restored || limit === 0 || !home.data?.access.allowed) return;
    const liveIds = home.data.live.map((s) => s.id);
    let next = restoreLayout(window.localStorage.getItem(STORAGE_KEY), liveIds, limit);
    // "Watch several" on a stream page brings that stream along.
    const url = new URL(window.location.href);
    const added = url.searchParams.get("add");
    if (added) {
      if (liveIds.includes(added)) next = bringIn(next, added, limit);
      // Used once: a reload must not bring back a stream the viewer removed.
      url.searchParams.delete("add");
      window.history.replaceState(window.history.state, "", url);
    }
    setLayout(next);
    setRestored(true);
  }, [restored, home.data, limit]);

  React.useEffect(() => {
    if (restored) window.localStorage.setItem(STORAGE_KEY, serializeLayout(layout));
  }, [layout, restored]);

  React.useEffect(() => {
    if (limit > 0) setLayout((l) => clampLayout(l, limit));
  }, [limit]);

  const ids = layout.ids.slice(0, limit);
  const tiles = useQuery({
    queryKey: ["multi-stream", "tiles", [...ids].sort().join(","), device],
    queryFn: async () =>
      (await apiGet<{ data: { tiles: Tile[] } }>("/api/multi-stream/tiles", { ids: ids.join(","), device: device! }))!.data
        .tiles,
    enabled: Boolean(access?.allowed) && ids.length > 0 && device !== null,
    refetchInterval: REFRESH_MS,
    placeholderData: keepPreviousData,
  });

  if (home.isPending) {
    return (
      <Shell>
        <div className="grid gap-3 md:grid-cols-2" aria-label="Loading">
          <div className="aspect-video rounded-xl bg-card" />
          <div className="aspect-video rounded-xl bg-card" />
        </div>
      </Shell>
    );
  }

  // A failed background refresh keeps what is playing; only a first load can fail here.
  if (!home.data) {
    return (
      <Shell>
        <Notice title="Multi-stream did not load" text="Check your connection and try again.">
          <Button className="h-12 px-6" onClick={() => void home.refetch()}>
            Try again
          </Button>
        </Notice>
      </Shell>
    );
  }

  if (!access!.allowed) return <Pitch home={home.data} />;

  const live = home.data.live;
  const choices = live.filter((s) => !ids.includes(s.id));
  const room = ids.length < limit;
  const byId = new Map((tiles.data ?? []).map((t) => [t.id, t]));
  const desktopBig = layout.bigId !== null && device === "desktop";

  const pick = (id: string) => {
    if (swapping) {
      setLayout((l) => swapStream(l, swapping, id));
      setSwapping(null);
      return;
    }
    setLayout((l) => addStream(l, id, limit));
  };

  return (
    <Shell>
      <p className="text-sm text-muted-foreground">{dataNote(ids.length)}</p>

      {ids.length > 0 ? (
        <div className={cn("grid gap-3", ids.length > 1 && (desktopBig ? "md:grid-cols-3" : "md:grid-cols-2"))}>
          {ids.map((id) => {
            const tile = byId.get(id);
            const big = layout.bigId === id;
            const sound = !isMuted(layout, id);
            const title = tile && tile.state !== "gone" ? tile.title : "Stream";
            return (
              <section
                key={id}
                className={cn(
                  "overflow-hidden rounded-xl bg-card",
                  big && "order-first",
                  big && desktopBig && "md:col-span-3",
                )}
              >
                {!tile ? (
                  tiles.isError ? (
                    <TileMessage text="This tile did not load.">
                      <Button className="h-11 px-5" onClick={() => void tiles.refetch()}>
                        Try again
                      </Button>
                    </TileMessage>
                  ) : (
                    <div className="aspect-video bg-background" aria-label="Loading" />
                  )
                ) : tile.state === "live" ? (
                  <div
                    onClick={() => setLayout((l) => giveSound(l, id))}
                    onDoubleClick={() => setLayout((l) => toggleBig(l, id))}
                    className="relative cursor-pointer"
                  >
                    <TilePlayer
                      streamId={id}
                      hlsUrl={tile.hlsUrl}
                      cappedUrl={tile.cappedUrl}
                      poster={tile.thumbnailUrl}
                      muted={!sound}
                      focused={isFocused(layout, id)}
                      onSoundBlocked={() => setLayout((l) => ({ ...l, soundId: null }))}
                    />
                    <span
                      className={cn(
                        "pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold",
                        sound ? "bg-primary text-primary-foreground" : "bg-black/70 text-white",
                      )}
                    >
                      {sound ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
                      {sound ? "Sound on" : "Muted"}
                    </span>
                  </div>
                ) : (
                  <TileMessage
                    text={
                      tile.state === "locked"
                        ? "This stream is for Premium members."
                        : "This stream has ended."
                    }
                  >
                    {choices.length > 0 ? (
                      <Button className="h-11 px-5" onClick={() => setSwapping(id)}>
                        Swap for another
                      </Button>
                    ) : (
                      <p className="text-sm text-muted-foreground">Nothing else is live right now.</p>
                    )}
                  </TileMessage>
                )}
                <div className="flex items-center gap-2 p-2 pl-3">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{title}</p>
                  {tile?.state === "live" ? (
                    <>
                      <Button
                        variant="ghost"
                        className="size-11"
                        aria-label={sound ? "Sound is on for this stream" : "Turn on this stream's sound"}
                        aria-pressed={sound}
                        onClick={() => setLayout((l) => giveSound(l, id))}
                      >
                        {sound ? <Volume2 /> : <VolumeX />}
                      </Button>
                      {ids.length > 1 ? (
                        <Button
                          variant="ghost"
                          className="size-11"
                          aria-label={big ? "Make this stream smaller" : "Make this stream the big one"}
                          aria-pressed={big}
                          onClick={() => setLayout((l) => toggleBig(l, id))}
                        >
                          {big ? <Minimize /> : <Maximize />}
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                  <Button
                    variant="ghost"
                    className="size-11"
                    aria-label={`Remove ${title}`}
                    onClick={() => {
                      setSwapping(null);
                      setLayout((l) => removeStream(l, id));
                    }}
                  >
                    <X />
                  </Button>
                </div>
              </section>
            );
          })}
        </div>
      ) : null}

      {live.length === 0 ? (
        <Notice title="Nothing is live right now" text="Come back when a broadcast is on.">
          <Button asChild className="h-12 px-6">
            <Link href="/schedule">See the schedule</Link>
          </Button>
        </Notice>
      ) : choices.length === 0 ? null : !room && !swapping ? (
        <p className="text-sm text-muted-foreground">
          This screen shows up to {limit} streams. Remove one to add another.
        </p>
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-foreground">
              {swapping ? "Swap in" : ids.length === 0 ? "Pick what to watch" : "Add a stream"}
            </h2>
            {swapping ? (
              <Button variant="ghost" className="h-11" onClick={() => setSwapping(null)}>
                Cancel
              </Button>
            ) : null}
          </div>
          <ul className="space-y-2">
            {choices.map((s) => (
              <li key={s.id} className="flex items-center gap-3 rounded-xl bg-card p-2">
                <MediaImage
                  src={s.thumbnailUrl}
                  alt=""
                  seed={s.id}
                  className="aspect-video w-24 shrink-0 rounded-md object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{s.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{s.streamerName}</p>
                </div>
                <Button className="h-12 px-5" onClick={() => pick(s.id)}>
                  <Plus />
                  {swapping ? "Swap" : "Add"}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Shell>
  );
}

/** What it is, for anyone who cannot use it yet. Offers nothing to buy unless the plan is on sale. */
function Pitch({ home }: { home: MultiStreamHome }) {
  const { access, limits } = home;
  return (
    <Shell>
      <Notice
        title={`Watch several live streams at once with ${access.planName}`}
        text={`Up to ${limits.desktop} streams on a computer and ${limits.phone} on a phone. Tap one to hear it, make it the big one, swap another in when a stream ends.`}
      >
        {!access.signedIn ? (
          <Button asChild className="h-12 px-6">
            <Link href="/login?next=/multi-stream">Sign in</Link>
          </Button>
        ) : access.onSale ? (
          <Button asChild className="h-12 px-6">
            <Link href="/upgrade">See {access.planName}</Link>
          </Button>
        ) : (
          <p className="text-sm font-semibold text-foreground">
            {access.planName} is not on sale yet. It is coming.
          </p>
        )}
      </Notice>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">Watch several</h1>
      {children}
    </div>
  );
}

function Notice({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-2 py-12 text-center">
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      <p className="text-sm text-muted-foreground">{text}</p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function TileMessage({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div className="flex aspect-video flex-col items-center justify-center gap-3 bg-background px-4 text-center">
      <p className="text-sm font-semibold text-foreground">{text}</p>
      {children}
    </div>
  );
}
