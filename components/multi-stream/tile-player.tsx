"use client";

import * as React from "react";
import type HlsType from "hls.js";

import { useScreenSeat } from "@/hooks/use-screen-seat";
import { useStreamHeartbeat } from "@/hooks/use-stream-heartbeat";
import { ViewerMark } from "@/components/stream/viewer-mark";
import { capHeightFor, capLevelIndex } from "@/lib/multi-stream/rules";
import { forgetRung, reportRung, rungFromUrl } from "@/lib/video/current-rung";
import { withToken } from "@/lib/video/playback-src";

/** A live player that has nothing buffered asks for its source again this often. */
const RECOVERY_MS = 8_000;

/** The URL without its token: a new token for the same stream must not restart the picture. */
const baseOf = (url: string) => withToken(url, "");

interface TilePlayerProps {
  streamId: string;
  hlsUrl: string;
  cappedUrl: string;
  poster?: string;
  muted: boolean;
  /** The one tile that may climb above the background cap. */
  focused: boolean;
  onSoundBlocked: () => void;
}

export function TilePlayer({
  streamId,
  hlsUrl,
  cappedUrl,
  poster,
  muted,
  focused,
  onSoundBlocked,
}: TilePlayerProps) {
  const boxRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const hlsRef = React.useRef<HlsType | null>(null);
  const [onScreen, setOnScreen] = React.useState(true);
  const [hidden, setHidden] = React.useState(false);
  const [nativeHls, setNativeHls] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  // Every tile in this browser is the same device, so together they hold one of the plan's screens.
  const [videoEl, setVideoEl] = React.useState<HTMLVideoElement | null>(null);
  React.useEffect(() => setVideoEl(videoRef.current), []);
  const seat = useScreenSeat(videoEl);

  // Off screen is paused; a hidden tab keeps only the tile with the sound.
  const paused = !onScreen || (hidden && muted);
  useStreamHeartbeat(streamId, !paused);

  React.useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(([entry]) => setOnScreen(entry!.isIntersecting), {
      threshold: 0.25,
    });
    seen.observe(box);
    const onVisibility = () => setHidden(document.visibilityState !== "visible");
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const focusedRef = React.useRef(focused);
  focusedRef.current = focused;
  const urlRef = React.useRef(hlsUrl);
  urlRef.current = hlsUrl;

  const pausedRef = React.useRef(paused);
  pausedRef.current = paused;

  const applyCap = React.useCallback((instance: HlsType) => {
    instance.autoLevelCapping = capLevelIndex(
      instance.levels.map((l) => l.height ?? 0),
      capHeightFor(focusedRef.current),
    );
  }, []);

  // Browsers without Media Source (iOS Safari) play the manifest themselves, so the cap is in the URL.
  const nativeSrc = nativeHls ? (focused ? hlsUrl : cappedUrl) : "";
  const nativeKey = baseOf(nativeSrc);
  const nativeRef = React.useRef(nativeSrc);
  nativeRef.current = nativeSrc;
  React.useEffect(() => {
    const video = videoRef.current;
    if (!video || !nativeKey) return;
    video.src = nativeRef.current;
    return () => {
      // Removing the element alone can leave Safari downloading.
      video.removeAttribute("src");
      video.load();
    };
  }, [nativeKey]);

  const key = baseOf(hlsUrl);
  React.useEffect(() => {
    let cancelled = false;
    let heal: ReturnType<typeof setInterval> | null = null;
    setFailed(false);

    void import("hls.js").then(({ default: Hls }) => {
      const video = videoRef.current;
      if (cancelled || !video) return;
      if (!Hls.isSupported()) {
        if (video.canPlayType("application/vnd.apple.mpegurl")) setNativeHls(true);
        else setFailed(true);
        return;
      }
      const instance = new Hls({
        liveSyncDurationCount: 6,
        maxBufferLength: 20,
        maxMaxBufferLength: 30,
        backBufferLength: 10,
        // Started by hand below, after the cap is set and only for a tile that is playing.
        autoStartLoad: false,
      });
      hlsRef.current = instance;
      instance.on(Hls.Events.MANIFEST_PARSED, () => {
        applyCap(instance);
        if (!pausedRef.current) instance.startLoad();
      });
      instance.on(Hls.Events.LEVEL_SWITCHED, (_e, data) =>
        reportRung(streamId, rungFromUrl(instance.levels[data.level]?.url?.[0])),
      );
      instance.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (!pausedRef.current) instance.startLoad();
        }
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) instance.recoverMediaError();
        else setFailed(true);
      });
      instance.attachMedia(video);
      instance.loadSource(urlRef.current);
      heal = setInterval(() => {
        if (video.paused || video.buffered.length > 0 || video.readyState >= 2) return;
        instance.loadSource(urlRef.current);
        instance.startLoad();
      }, RECOVERY_MS);
    });

    return () => {
      cancelled = true;
      if (heal) clearInterval(heal);
      forgetRung(streamId);
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [key, streamId, applyCap]);

  React.useEffect(() => {
    const instance = hlsRef.current;
    if (instance && instance.levels.length > 0) applyCap(instance);
  }, [focused, applyCap]);

  const blockedRef = React.useRef(onSoundBlocked);
  blockedRef.current = onSoundBlocked;
  const stoppedRef = React.useRef(false);
  React.useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    if (paused) {
      video.pause();
      hlsRef.current?.stopLoad();
      stoppedRef.current = true;
      return;
    }
    const start = () => {
      void video.play().catch((error: unknown) => {
        // Only a browser refusal. A source still attaching rejects with AbortError.
        if ((error as Error)?.name !== "NotAllowedError" || video.muted || cancelled) return;
        // The browser refuses sound without a tap: play silently and say so.
        video.muted = true;
        blockedRef.current();
        void video.play().catch(() => {});
      });
    };
    let cancelled = false;
    const instance = hlsRef.current;
    if (instance) {
      // Restarting a loader that is already running would drop its download.
      if (stoppedRef.current) instance.startLoad();
      stoppedRef.current = false;
      const live = instance.liveSyncPosition;
      if (live && live - video.currentTime > 30) video.currentTime = live;
    }
    start();
    video.addEventListener("canplay", start);
    return () => {
      cancelled = true;
      video.removeEventListener("canplay", start);
    };
  }, [muted, paused, key, nativeKey]);

  return (
    <div ref={boxRef} className="relative aspect-video w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        poster={poster}
        playsInline
        muted={muted}
        className="absolute inset-0 h-full w-full bg-black object-contain"
      />
      {seat.code && <ViewerMark code={seat.code} />}
      {seat.refused ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90 px-4 text-center">
          <p className="text-sm text-white">{seat.refused}</p>
        </div>
      ) : failed ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/90 px-4 text-center">
          <p className="text-sm text-white">This stream cannot be played right now.</p>
        </div>
      ) : null}
    </div>
  );
}
