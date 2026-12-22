"use client";

import * as React from "react";

import { MARK_SPOTS, nextMarkDelayMs, nextMarkSpot } from "@/lib/playback/model";

/**
 * The account code over the picture. It lives inside the player's own box, so it is there in fullscreen too, and it
 * moves so it cannot be covered or cropped once and for all. Flat faint text on a faint flat backing, so it reads on a bright frame too. No shadow.
 */
export function ViewerMark({ code }: { code: string }) {
  const [spot, setSpot] = React.useState(0);

  React.useEffect(() => {
    let timer: number;
    const move = () => {
      timer = window.setTimeout(() => {
        setSpot((s) => nextMarkSpot(s, Math.random()));
        move();
      }, nextMarkDelayMs(Math.random()));
    };
    move();
    return () => window.clearTimeout(timer);
  }, []);

  const at = MARK_SPOTS[spot]!;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute z-20 select-none rounded-sm bg-black/25 px-1 font-mono text-[11px] text-white/60 sm:text-xs"
      style={{ top: `${at.top}%`, left: `${at.left}%` }}
    >
      {code}
    </span>
  );
}
