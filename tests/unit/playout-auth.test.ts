import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const store = vi.hoisted(() => ({ keys: new Map<string, any>() }));
vi.mock("@/lib/playout/keys", async () => {
  const kf = await import("@/lib/playout/key-format");
  return {
    resolveKey: async (presented: string) => {
      const p = kf.parseKey(presented);
      if (!p) return null;
      const k = store.keys.get(p.prefix);
      if (!k || !kf.verifyKey(presented, k.hash) || k.revoked) return null;
      return { keyId: k.id, label: k.label, scopes: k.scopes, stream: { id: "stream_main", name: "EVO TV Channel" } };
    },
    touchKey: async () => undefined,
  };
});

import { authenticate, channelMatches } from "@/lib/playout/auth";
import { generateKey } from "@/lib/playout/key-format";
import { resetLimits } from "@/lib/playout/rate-limit";

function mk(scopes = ["schedule", "now-airing"], revoked = false) {
  const g = generateKey();
  store.keys.set(g.prefix, { id: `k_${g.prefix}`, label: "Office PC", hash: g.hash, scopes, revoked });
  return g.key;
}
const req = (key?: string, ip = "1.2.3.4") =>
  new NextRequest("http://localhost/api/playout/v1/whoami", {
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "x-forwarded-for": ip },
  });
const body = async (r: Response) => r.json();

beforeEach(() => {
  resetLimits();
  store.keys.clear();
});

describe("playout auth", () => {
  it("accepts a live key", async () => {
    const r = await authenticate(req(mk()), "schedule");
    expect(r.ok).toBe(true);
  });
  it("401 UNAUTHORIZED for missing, unknown, malformed and revoked keys, all alike", async () => {
    const revoked = mk(["schedule"], true);
    const unknown = generateKey().key;
    for (const k of [undefined, unknown, "garbage", revoked]) {
      const r = await authenticate(req(k), "schedule");
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.response.status).toBe(401);
        expect(await body(r.response)).toEqual({
          status: "error",
          data: null,
          message: "Missing, unknown or revoked playout key.",
          code: "UNAUTHORIZED",
        });
      }
    }
  });
  it("403 when the key lacks the scope", async () => {
    const r = await authenticate(req(mk(["now-airing"])), "schedule");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect((await body(r.response)).code).toBe("FORBIDDEN_CHANNEL");
    }
  });
  it("whoami needs no scope", async () => {
    expect((await authenticate(req(mk(["now-airing"])), null)).ok).toBe(true);
  });
  it("429 with Retry-After after too many wrong keys from one address", async () => {
    let last: any;
    for (let i = 0; i < 25; i++) last = await authenticate(req(generateKey().key), "schedule");
    expect(last.ok).toBe(false);
    expect(last.response.status).toBe(429);
    expect(Number(last.response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await body(last.response)).code).toBe("RATE_LIMITED");
  });
  it("429 per key", async () => {
    const k = mk();
    let last: any;
    for (let i = 0; i < 61; i++) last = await authenticate(req(k, `9.9.9.${i % 200}`), "schedule");
    expect(last.ok).toBe(false);
    expect(last.response.status).toBe(429);
  });
});

describe("channel claim", () => {
  const key = { keyId: "k", label: "l", scopes: [], stream: { id: "stream_main", name: "EVO TV Channel" } } as any;
  it("passes when absent or matching id or name, refuses another", () => {
    expect(channelMatches(undefined, key)).toBe(true);
    expect(channelMatches("", key)).toBe(true);
    expect(channelMatches("stream_main", key)).toBe(true);
    expect(channelMatches("evo tv channel", key)).toBe(true);
    expect(channelMatches("Other", key)).toBe(false);
  });
});
