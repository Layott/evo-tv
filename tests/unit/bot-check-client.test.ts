import { afterEach, describe, expect, it, vi } from "vitest";
import { createChallenge } from "altcha-lib";
import { issueChallenge, verifyBotCheck } from "@/lib/bot-check";
import { prepareBotCheck, solveBotCheck } from "@/lib/bot-check/client";
import { BOT_CHECK_LIFETIME_MS } from "@/lib/bot-check/header";
import { findNumber } from "@/lib/bot-check/solve";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function stubChallengeEndpoint() {
  const fetchMock = vi.fn(async () => Response.json({ status: "ok", data: await issueChallenge() }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("solveBotCheck", () => {
  // No Worker in node, so this is the chunked main-thread path.
  it("produces a header the server accepts", async () => {
    stubChallengeEndpoint();
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
  });

  it("solves in a worker when one starts", async () => {
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((e: { data: number | null }) => void) | null = null;
        onerror: unknown = null;
        terminate = terminate;
        postMessage(m: { salt: string; challenge: string; maxnumber: number }) {
          queueMicrotask(() =>
            this.onmessage?.({ data: findNumber(m.salt, m.challenge, 0, m.maxnumber) }),
          );
        }
      },
    );
    stubChallengeEndpoint();
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("falls back when the worker fails to load", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: unknown = null;
        onerror: ((e: Error) => void) | null = null;
        terminate() {}
        postMessage() {
          queueMicrotask(() => this.onerror?.(new Error("blocked")));
        }
      },
    );
    stubChallengeEndpoint();
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
  });

  it("uses a prefetched challenge, once", async () => {
    const fetchMock = stubChallengeEndpoint();
    prepareBotCheck();
    prepareBotCheck();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const first = await solveBotCheck();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await solveBotCheck();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await verifyBotCheck(first)).toEqual({ ok: true });
    expect(await verifyBotCheck(second)).toEqual({ ok: true });
  });

  it("does not use a prefetched challenge that is about to expire", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetchMock = stubChallengeEndpoint();
    prepareBotCheck();
    vi.setSystemTime(Date.now() + BOT_CHECK_LIFETIME_MS);
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fetches again when the early fetch failed", async () => {
    const fetchMock = stubChallengeEndpoint();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    prepareBotCheck();
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
  });

  it("solves the worst case in under 300 ms", async () => {
    const { maxnumber } = await issueChallenge();
    const worst = await createChallenge({
      algorithm: "SHA-256",
      hmacKey: "benchmark",
      maxnumber,
      number: maxnumber,
    });
    const started = performance.now();
    const found = findNumber(worst.salt, worst.challenge, 0, maxnumber);
    const took = performance.now() - started;
    console.log(`[bot-check] ${maxnumber} attempts in ${took.toFixed(0)} ms`);
    expect(found).toBe(maxnumber);
    expect(took).toBeLessThan(300);
  });
});
