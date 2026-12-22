"use client";

import * as React from "react";
import type { Ad } from "@/lib/types";
import { pickAd } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { MediaImage } from "@/components/ui/media-image";
import { SkipForward } from "@/components/icons";

/**
 * The preroll a viewer without ad-free playback sits through, on the stream page and in a watch party alike.
 *
 * `enabled` false means nothing to show and `done` is true, so a member who pays for no ads is never held up.
 * `key` is what a new preroll belongs to.
 */
export function usePreroll(enabled: boolean, key: string) {
  const [ad, setAd] = React.useState<Ad | null>(null);
  const [timeLeft, setTimeLeft] = React.useState(5);
  const [skippable, setSkippable] = React.useState(false);
  const [finished, setFinished] = React.useState(false);

  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    pickAd("stream_preroll").then((a) => {
      if (!cancelled) setAd(a);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, key]);

  React.useEffect(() => {
    if (finished || !ad) return;
    const interval = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          clearInterval(interval);
          setFinished(true);
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    const skipTimer = setTimeout(() => setSkippable(true), 3000);
    return () => {
      clearInterval(interval);
      clearTimeout(skipTimer);
    };
  }, [ad, finished]);

  return { ad: enabled && !finished ? ad : null, timeLeft, skippable, skip: () => setFinished(true) };
}

export function PrerollAd({
  ad,
  timeLeft,
  skippable,
  onSkip,
}: {
  ad: Ad;
  timeLeft: number;
  skippable: boolean;
  onSkip: () => void;
}) {
  return (
    <div className="relative aspect-video w-full bg-black">
      <MediaImage src={ad.mediaUrl} alt={ad.advertiser} className="absolute inset-0 size-full object-cover" />
      <div className="absolute top-3 left-3 rounded bg-black/70 px-2 py-1 text-xs font-semibold text-white">
        Ad · {ad.advertiser}
      </div>
      <div className="absolute bottom-3 right-3">
        {skippable ? (
          <Button size="sm" onClick={onSkip} className="bg-black/80 text-white hover:bg-black">
            <SkipForward className="size-4" />
            Skip ad
          </Button>
        ) : (
          <div className="rounded bg-black/70 px-3 py-1.5 text-xs text-white">
            Skip in {Math.max(0, 3 - (5 - timeLeft))}s
          </div>
        )}
      </div>
      <div className="absolute bottom-3 left-3 rounded bg-black/70 px-2 py-1 text-xs text-white">
        Resumes in {timeLeft}s
      </div>
    </div>
  );
}
