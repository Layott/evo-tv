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
    <div className="w-full bg-black">
      <div className="relative aspect-video w-full">
        <MediaImage src={ad.mediaUrl} alt={ad.advertiser} className="absolute inset-0 size-full object-cover" />
      </div>
      <div className="flex flex-wrap items-center gap-2 bg-card px-3 py-2">
        <p className="min-w-0 flex-1 text-xs text-foreground">
          Ad · {ad.advertiser}. Resumes in {timeLeft}s
        </p>
        {skippable ? (
          <Button onClick={onSkip} className="h-11">
            <SkipForward className="size-4" />
            Skip ad
          </Button>
        ) : (
          <p className="flex h-11 items-center text-xs text-muted-foreground">
            Skip in {Math.max(0, 3 - (5 - timeLeft))}s
          </p>
        )}
      </div>
    </div>
  );
}
