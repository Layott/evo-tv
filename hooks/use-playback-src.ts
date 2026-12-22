"use client";

import * as React from "react";

import { SCREEN_LIMIT } from "@/lib/playback/model";
import { sameVideo, tokenOf, withToken } from "@/lib/video/playback-src";

const RENEW_GAP_MS = 30_000;

/**
 * The address to play, a way to renew it when the server refuses it (a long pause), and the sentence to show when
 * the refusal is the plan's screens limit.
 */
export function usePlaybackSrc(incoming: string): [string, () => Promise<boolean>, string | null] {
  const [full, setFull] = React.useState<string | null>(null);
  const [held, setHeld] = React.useState(incoming);
  const src = sameVideo(held, incoming) ? held : incoming;
  if (src !== held) setHeld(src);
  const last = React.useRef(0);

  const renew = React.useCallback(async () => {
    const token = tokenOf(src);
    if (!token || Date.now() - last.current < RENEW_GAP_MS) return false;
    last.current = Date.now();
    try {
      const res = await fetch(`/api/playback/renew?t=${encodeURIComponent(token)}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const refusal = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
        setFull(refusal.code === SCREEN_LIMIT ? (refusal.message ?? null) : null);
        return false;
      }
      setFull(null);
      const next = ((await res.json()) as { data?: { token?: string } }).data?.token;
      if (!next || next === token) return false;
      setHeld(withToken(src, next));
      return true;
    } catch {
      return false;
    }
  }, [src]);

  return [src, renew, full];
}
