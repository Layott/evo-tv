"use client";

import * as React from "react";

import { VideoPlayer } from "@/components/stream/video-player";
import { ChannelBreaks } from "@/components/stream/channel-breaks";
import { Button } from "@/components/ui/button";
import { Play } from "@/components/icons";
import { sendHostState } from "@/lib/parties/client";
import { correction, hostQuiet, HOST_TICK_MS, type SyncState } from "@/lib/parties/sync";
import type { PartyMedia } from "@/lib/parties/model";

/** The newest host state and when it reached this browser. */
export interface Received {
  state: SyncState;
  at: number;
}

interface Props {
  token: string;
  media: PartyMedia & { src: string };
  isHost: boolean;
  received: Received | null;
}

/**
 * The player inside a party. A recording is kept in step: the host's play, pause and seek are reported, and a
 * guest follows them. A guest who pauses is left alone until they ask to catch up. A live broadcast has nothing to
 * sync, everyone is at the live edge.
 */
export function PartyPlayer({ token, media, isHost, received }: Props) {
  const [video, setVideo] = React.useState<HTMLVideoElement | null>(null);
  const [behind, setBehind] = React.useState(false);
  const behindRef = React.useRef(false);
  const receivedRef = React.useRef(received);
  receivedRef.current = received;
  const synced = !media.isLive;
  // Frozen for this item: a fresh playback ticket on a refetch must not reload the picture.
  const [src] = React.useState(media.src);

  const setDetached = React.useCallback((value: boolean) => {
    behindRef.current = value;
    setBehind(value);
  }, []);

  const follow = React.useCallback(() => {
    const now = receivedRef.current;
    if (!video || !now || behindRef.current || video.readyState < 1) return;
    const c = correction(now.state, Date.now() - now.at, {
      positionSec: video.currentTime,
      paused: video.paused,
      durationSec: video.duration,
    });
    if (c.seekTo !== undefined) video.currentTime = c.seekTo;
    if (c.pause) video.pause();
    // A browser may refuse to start sound without a tap; the catch up button is that tap.
    if (c.play) void video.play().catch(() => setDetached(true));
  }, [video, setDetached]);

  // Guest: follow each new frame, and check for drift in between.
  React.useEffect(() => {
    if (!video || isHost || !synced) return;
    follow();
    const timer = setInterval(follow, 1000);
    const onPause = () => {
      // Only ever paused by us while the host is paused, so this one was the guest.
      const now = receivedRef.current;
      if (now?.state.playing && !hostQuiet(Date.now() - now.at) && !video.ended && video.readyState >= 3) {
        setDetached(true);
      }
    };
    video.addEventListener("pause", onPause);
    video.addEventListener("loadedmetadata", follow);
    return () => {
      clearInterval(timer);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("loadedmetadata", follow);
    };
  }, [video, isHost, synced, follow, received, setDetached]);

  // Host: report what the player does.
  const restored = React.useRef(false);
  React.useEffect(() => {
    if (!video || !isHost || !synced) return;
    let queued: ReturnType<typeof setTimeout> | undefined;
    let lastSent = 0;
    const report = (playing?: boolean) => {
      // Until the player is back where the party was, it must not tell everyone to go to the start.
      if (!restored.current) return;
      clearTimeout(queued);
      queued = setTimeout(() => {
        lastSent = Date.now();
        void sendHostState(token, playing ?? !video.paused, video.currentTime).catch(() => {});
      }, 100);
    };
    const restore = () => {
      if (restored.current) return;
      const at = receivedRef.current?.state.positionSec ?? 0;
      if (at > 1) video.currentTime = at;
      restored.current = true;
    };
    const events: Array<[string, () => void]> = [
      ["loadedmetadata", restore],
      ["play", () => report()],
      ["pause", () => report()],
      ["seeked", () => report()],
      ["playing", () => report(true)],
      // Buffering: the guests wait with the host.
      ["waiting", () => report(false)],
      [
        "timeupdate",
        () => {
          if (!video.paused && Date.now() - lastSent >= HOST_TICK_MS) report();
        },
      ],
    ];
    events.forEach(([name, fn]) => video.addEventListener(name, fn));
    if (video.readyState >= 1) restore();
    return () => {
      clearTimeout(queued);
      events.forEach(([name, fn]) => video.removeEventListener(name, fn));
    };
  }, [video, isHost, synced, token]);

  const catchUp = () => {
    setDetached(false);
    follow();
    if (receivedRef.current?.state.playing) void video?.play().catch(() => setDetached(true));
  };

  const player = (
    <VideoPlayer
      src={src}
      poster={media.thumbnailUrl}
      autoPlay={media.isLive}
      isLive={media.isLive}
      mediaId={media.id}
      onReady={setVideo}
      analytics={media.type === "stream" ? undefined : { type: media.type, id: media.id }}
    />
  );

  return (
    <div>
      <div className="overflow-hidden rounded-xl bg-black">
        {media.isChannel ? (
          <ChannelBreaks nowNext={null} streamId={media.id}>
            {player}
          </ChannelBreaks>
        ) : (
          player
        )}
      </div>
      {synced && !isHost && behind ? (
        <Button onClick={catchUp} className="mt-3 h-12 w-full">
          <Play className="size-4" />
          Catch up with the host
        </Button>
      ) : null}
    </div>
  );
}
