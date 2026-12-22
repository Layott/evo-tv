"use client";

import * as React from "react";

import { SCREEN_LIMIT, SEAT_BEAT_MS } from "@/lib/playback/model";

const DEVICE_KEY = "evotv.playbackDevice";

let memoryId = "";

/** This browser, as one device. Random, names nobody; a browser that refuses storage gets one per page. */
function deviceId(): string {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored) return stored;
    const id = fresh();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return (memoryId ||= fresh());
  }
}

function send(method: "POST" | "DELETE") {
  return fetch("/api/playback/seat", {
    method,
    credentials: "include",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceId: deviceId() }),
  });
}

/**
 * Holds this device's screen while `video` plays, and brings back the account code to draw over it.
 *
 * Refused: the video is paused and `refused` holds the sentence to show. A request that fails is not a refusal.
 */
export function useScreenSeat(video: HTMLVideoElement | null) {
  const [refused, setRefused] = React.useState<string | null>(null);
  const [code, setCode] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!video) return;
    let stopped = false;
    let held = false;
    let timer: number | undefined;

    const release = () => {
      window.clearInterval(timer);
      if (!held) return;
      held = false;
      void send("DELETE").catch(() => {});
    };

    const beat = async () => {
      held = true;
      try {
        const res = await send("POST");
        const body = (await res.json()) as { code?: string; message?: string; data?: { code: string | null } };
        if (stopped) return;
        if (res.status === 409 && body.code === SCREEN_LIMIT) {
          held = false;
          window.clearInterval(timer);
          setRefused(body.message ?? null);
          video.pause();
          return;
        }
        setRefused(null);
        setCode(body.data?.code ?? null);
      } catch {
        // A missed beat frees the screen after a minute at worst.
      }
    };

    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(() => void beat(), SEAT_BEAT_MS);
      void beat();
    };

    video.addEventListener("play", start);
    video.addEventListener("pause", release);
    video.addEventListener("ended", release);
    window.addEventListener("pagehide", release);
    if (!video.paused) start();

    return () => {
      stopped = true;
      release();
      video.removeEventListener("play", start);
      video.removeEventListener("pause", release);
      video.removeEventListener("ended", release);
      window.removeEventListener("pagehide", release);
    };
  }, [video]);

  return { refused, code };
}
