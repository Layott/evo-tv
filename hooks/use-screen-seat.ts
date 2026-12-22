"use client";

import * as React from "react";

import {
  otherScreenHolders,
  SCREEN_LIMIT,
  SEAT_BEAT_MS,
  SEAT_RELEASE_AFTER_MS,
  SEAT_STALE_MS,
} from "@/lib/playback/model";

const DEVICE_KEY = "evotv.playbackDevice";
const HOLDERS_KEY = "evotv.playbackHolders";

let memoryId = "";
let memoryHolders: Record<string, number> = {};

function readHolders(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(HOLDERS_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return memoryHolders;
  }
}

/** Note that this player is playing (`at`) or has stopped (null). Entries nobody refreshes are dropped. */
function markHolder(id: string, at: number | null) {
  const now = Date.now();
  const next = Object.fromEntries(Object.entries(readHolders()).filter(([, t]) => t > now - SEAT_STALE_MS));
  if (at === null) delete next[id];
  else next[id] = at;
  memoryHolders = next;
  try {
    localStorage.setItem(HOLDERS_KEY, JSON.stringify(next));
  } catch {
    /* kept in memory for this page */
  }
}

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
    const holder = Math.random().toString(36).slice(2);

    const free = () => {
      if (!otherScreenHolders(readHolders(), holder, Date.now())) void send("DELETE").catch(() => {});
    };

    const release = (now = false) => {
      window.clearInterval(timer);
      if (!held) return;
      held = false;
      markHolder(holder, null);
      if (now) free();
      else window.setTimeout(free, SEAT_RELEASE_AFTER_MS);
    };
    const stop = () => release();
    const leave = () => release(true);

    const beat = async () => {
      held = true;
      markHolder(holder, Date.now());
      try {
        const res = await send("POST");
        const body = (await res.json()) as { code?: string; message?: string; data?: { code: string | null } };
        if (stopped) return;
        if (res.status === 409 && body.code === SCREEN_LIMIT) {
          held = false;
          markHolder(holder, null);
          window.clearInterval(timer);
          setRefused(body.message ?? null);
          video.pause();
          return;
        }
        // A server error is not an answer: keep the code already on the picture.
        if (!res.ok) return;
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
    video.addEventListener("pause", stop);
    video.addEventListener("ended", stop);
    window.addEventListener("pagehide", leave);
    if (!video.paused) start();

    return () => {
      stopped = true;
      release();
      video.removeEventListener("play", start);
      video.removeEventListener("pause", stop);
      video.removeEventListener("ended", stop);
      window.removeEventListener("pagehide", leave);
    };
  }, [video]);

  return { refused, code };
}
