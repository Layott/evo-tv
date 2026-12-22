"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { LiveBadge } from "@/components/ui/live-dot";
import { VideoPlayer } from "@/components/stream/video-player";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Radio, RotateCcw, SkipBack } from "@/components/icons";
import { getStreamDvr } from "@/lib/client";

/**
 * A live broadcast a viewer can rewind, back to its start (owner, 22 December 2026: "Build it all").
 *
 * Two players, never both at once. The live feed is the exact player the channel has always had, tuned in August
 * to hold a cushion behind the edge and never pull a viewer off it. Rewinding swaps it for the broadcast's own
 * recording, opened at the moment the viewer picked, with the ordinary scrub bar of a recorded video; "Go live"
 * swaps back. A viewer who never rewinds gets the live player exactly as before.
 *
 * The bar only appears when the broadcast is being recorded and something has arrived: never on the 24/7
 * channel, never signed out (the API answers `available: false` for both).
 */

const BEHIND_LIVE_SEC = 20; // the live player's cushion, so "back 30 s" means 30 s behind what was on screen
const EDGE_MARGIN_SEC = 6; // never open the recording on a segment that may not have landed yet
// Buttons are 40 px tall on a phone (a thumb), the compact 32 px from the sm breakpoint up.

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

type Mode = { kind: "live" } | { kind: "rewound"; url: string; start: number };

export function LiveRewindPlayer({
  streamId,
  liveSrc,
  poster,
  mediaId,
  premium,
}: {
  streamId: string;
  liveSrc: string;
  poster?: string;
  mediaId?: string;
  premium?: boolean;
}) {
  const [mode, setMode] = React.useState<Mode>({ kind: "live" });
  const [opening, setOpening] = React.useState(false);
  const [positionSec, setPositionSec] = React.useState(0);
  /** Where the thumb is while the viewer drags it; null when nobody is dragging. */
  const [dragSec, setDragSec] = React.useState<number | null>(null);

  const dvrQ = useQuery({
    queryKey: ["stream", streamId, "dvr"],
    queryFn: () => getStreamDvr(streamId),
    refetchInterval: 30_000,
  });
  const dvr = dvrQ.data;

  // The recording grows by a second every second; between answers, count it up here rather than asking again.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!dvr?.available) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [dvr?.available]);
  const recordedSec = dvr?.available
    ? (dvr.durationSec ?? 0) + Math.max(0, (now - dvrQ.dataUpdatedAt) / 1000)
    : 0;

  async function rewindTo(targetSec: number) {
    if (opening) return;
    setOpening(true);
    try {
      // Fresh: the URL carries a ticket, and the length decides how far back is real.
      const fresh = await getStreamDvr(streamId);
      if (!fresh.available || !fresh.url) {
        toast.error("Rewind is not ready for this broadcast yet. Try again in a moment.");
        return;
      }
      const latest = Math.max(0, (fresh.durationSec ?? 0) - EDGE_MARGIN_SEC);
      setPositionSec(Math.min(Math.max(0, targetSec), latest));
      setMode({ kind: "rewound", url: fresh.url, start: Math.min(Math.max(0, targetSec), latest) });
    } finally {
      setOpening(false);
    }
  }

  const behindSec = mode.kind === "rewound" ? Math.max(0, recordedSec - positionSec) : 0;

  return (
    <>
      {mode.kind === "live" ? (
        <VideoPlayer key="live" src={liveSrc} poster={poster} autoPlay isLive mediaId={mediaId} premium={premium} />
      ) : (
        <VideoPlayer
          key={`rewound-${mode.url}-${mode.start}`}
          src={mode.url}
          poster={poster}
          autoPlay
          isLive={false}
          startPosition={mode.start}
          mediaId={mediaId}
          premium={premium}
          onTimeUpdate={setPositionSec}
        />
      )}

      {dvr?.available ? (
        <div className="flex flex-col gap-2 bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
          {mode.kind === "live" ? (
            <>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-10 sm:h-8"
                  disabled={opening}
                  onClick={() => void rewindTo(0)}
                  aria-label="Watch this broadcast from the start"
                >
                  <SkipBack className="size-4" />
                  From the start
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-10 sm:h-8"
                  disabled={opening}
                  onClick={() => void rewindTo(recordedSec - BEHIND_LIVE_SEC - 30)}
                  aria-label="Go back 30 seconds"
                >
                  <RotateCcw className="size-4" />
                  30 s
                </Button>
              </div>
              <Slider
                className="min-h-10 flex-1"
                min={0}
                max={Math.max(1, Math.floor(recordedSec))}
                step={1}
                value={[Math.floor(dragSec ?? recordedSec)]}
                onValueChange={(v) => setDragSec(v[0] ?? null)}
                onValueCommit={(v) => {
                  setDragSec(null);
                  const picked = v[0] ?? recordedSec;
                  // Letting go near the edge means "stay live".
                  if (picked < recordedSec - 30) void rewindTo(picked);
                }}
                aria-label="Rewind through this broadcast"
              />
              <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {dragSec !== null ? (
                  <>
                    {clock(dragSec)} of {clock(recordedSec)}
                  </>
                ) : (
                  <>
                    <LiveBadge className="mr-2" />
                    on air {clock(recordedSec)}
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <p className="flex-1 text-xs text-muted-foreground tabular-nums">
                Watching from earlier in the broadcast,{" "}
                <span className="font-semibold text-foreground">{clock(behindSec)}</span> behind live
              </p>
              <Button
                type="button"
                size="sm"
                className="h-10 bg-red-600 text-white hover:bg-red-500 sm:h-8"
                onClick={() => setMode({ kind: "live" })}
              >
                <Radio className="size-4" />
                Go live
              </Button>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
