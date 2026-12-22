"use client";

import * as React from "react";
import { VideoPlayer } from "@/components/stream/video-player";
import type { Vod } from "@/lib/types";

interface VodPlayerProps {
  vod: Vod;
  onTimeUpdate?: (sec: number) => void;
  onReady?: (video: HTMLVideoElement) => void;
  seekRef?: React.MutableRefObject<((sec: number) => void) | null>;
}

export function VodPlayer({ vod, onTimeUpdate, onReady, seekRef }: VodPlayerProps) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  const handleReady = (video: HTMLVideoElement) => {
    videoRef.current = video;
    if (seekRef) {
      seekRef.current = (sec: number) => {
        if (videoRef.current) videoRef.current.currentTime = sec;
      };
    }
    onReady?.(video);
  };

  return (
    <VideoPlayer
      /*
       * The HLS ladder when there is one, the MP4 otherwise. This played the MP4 alone, so a video with only a
       * ladder (every replay of a broadcast, 22 December 2026) showed nothing, and an upload with both never
       * adapted to the viewer's connection. The upload form already said "the player falls back to the MP4".
       */
      src={vod.hlsUrl || vod.mp4Url}
      poster={vod.thumbnailUrl}
      chapters={vod.chapters}
      onTimeUpdate={onTimeUpdate}
      onReady={handleReady}
      mediaId={vod.id}
      premium={vod.isPremium}
      analytics={{ type: "vod", id: vod.id }}
    />
  );
}
