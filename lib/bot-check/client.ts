import { BOT_CHECK_LIFETIME_MS } from "./header";
import { findNumber } from "./solve";

export { BOT_CHECK_HEADER } from "./header";

interface Challenge {
  algorithm: "SHA-256";
  challenge: string;
  maxnumber: number;
  salt: string;
  signature: string;
}

/** A prefetched challenge is dropped this long before the server would refuse it. */
const EXPIRY_MARGIN_MS = 60 * 1000;

/** Attempts between two yields when there is no worker. */
const CHUNK = 2000;

interface Prefetch {
  baseUrl: string;
  fetchedAt: number;
  challenge: Promise<Challenge>;
}

let prefetched: Prefetch | null = null;

async function fetchChallenge(baseUrl: string): Promise<Challenge> {
  const res = await fetch(`${baseUrl}/api/bot-check/challenge`, { cache: "no-store" });
  if (!res.ok) throw new Error("BOT_CHECK_UNAVAILABLE");
  const { data } = (await res.json()) as { data: Challenge };
  return data;
}

/** Age on this device's own clock, so a wrong clock cannot matter. */
function usable(p: Prefetch | null, baseUrl: string): p is Prefetch {
  return (
    p !== null &&
    p.baseUrl === baseUrl &&
    Date.now() - p.fetchedAt < BOT_CHECK_LIFETIME_MS - EXPIRY_MARGIN_MS
  );
}

/**
 * Fetches a challenge ahead of the tap that will need it. Call it when a form
 * that uses `solveBotCheck` mounts or gets focus; calling it again is free.
 */
export function prepareBotCheck(baseUrl = ""): void {
  if (usable(prefetched, baseUrl)) return;
  const next = { baseUrl, fetchedAt: Date.now(), challenge: fetchChallenge(baseUrl) };
  prefetched = next;
  next.challenge.catch(() => {
    if (prefetched === next) prefetched = null;
  });
}

/** The prefetched challenge if it is still good, else a new one. Never twice. */
async function takeChallenge(baseUrl: string): Promise<Challenge> {
  const p = prefetched;
  if (usable(p, baseUrl)) {
    prefetched = null;
    try {
      return await p.challenge;
    } catch {
      // The early fetch failed; ask again now that it matters.
    }
  }
  return fetchChallenge(baseUrl);
}

/** Rejects when a worker cannot start, so the caller can solve here instead. */
function solveInWorker({ salt, challenge, maxnumber }: Challenge): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url));
    worker.onmessage = (event: MessageEvent<number | null>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(event);
    };
    worker.postMessage({ salt, challenge, maxnumber });
  });
}

async function solveInChunks({ salt, challenge, maxnumber }: Challenge): Promise<number | null> {
  for (let from = 0; from <= maxnumber; from += CHUNK) {
    const found = findNumber(salt, challenge, from, Math.min(from + CHUNK - 1, maxnumber));
    if (found !== null) return found;
    await new Promise((resume) => setTimeout(resume, 0));
  }
  return null;
}

/**
 * Solves a challenge. Resolves with the value of the `x-bot-check` header; each
 * value is accepted once, so ask again per request.
 */
export async function solveBotCheck(baseUrl = ""): Promise<string> {
  const data = await takeChallenge(baseUrl);
  const number = await solveInWorker(data).catch(() => solveInChunks(data));
  if (number === null) throw new Error("BOT_CHECK_UNSOLVED");

  return btoa(
    JSON.stringify({
      algorithm: data.algorithm,
      challenge: data.challenge,
      number,
      salt: data.salt,
      signature: data.signature,
    }),
  );
}
