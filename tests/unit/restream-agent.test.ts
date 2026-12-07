import { describe, expect, it, vi, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { backoffMs, diffRunning, ladderArgs, parseStat, pickSource, relayArgs, tail } from "../../deploy/restream/logic.mjs";
import { createSupervisor } from "../../deploy/restream/common.mjs";

const STAT = `<rtmp><server>
<application><name>live</name><live>
  <stream><name>stream_a_hi</name><client><publishing/></client></stream>
</live></application>
<application><name>ingest</name><live>
  <stream><name>stream_b</name><client><publishing/></client><client><active/></client></stream>
  <stream><name>stream_c</name><client><active/></client></stream>
</live></application>
</server></rtmp>`;

describe("relay source choice", () => {
  it("parses only publishers out of nginx stat", () => {
    expect(parseStat(STAT)).toEqual([
      { app: "live", name: "stream_a_hi" },
      { app: "ingest", name: "stream_b" },
    ]);
  });
  it("prefers the untouched ingest, then the highest rung, then a bare publish", () => {
    const live = [
      { app: "live", name: "s_low" }, { app: "live", name: "s_hi" }, { app: "live", name: "s_mid" }, { app: "ingest", name: "s" },
    ];
    expect(pickSource("s", live)).toEqual({ app: "ingest", name: "s" });
    expect(pickSource("s", live.slice(0, 3))).toEqual({ app: "live", name: "s_hi" });
    expect(pickSource("s", [{ app: "live", name: "s_fhd" }, ...live])).toEqual({ app: "ingest", name: "s" });
    expect(pickSource("s", [{ app: "live", name: "s_low" }])).toEqual({ app: "live", name: "s_low" });
    expect(pickSource("s", [{ app: "live", name: "s" }])).toEqual({ app: "live", name: "s" });
    expect(pickSource("s", [{ app: "live", name: "other_hi" }])).toBeNull();
    // a stream whose id merely starts the same must not match
    expect(pickSource("s", [{ app: "live", name: "s2_hi" }])).toBeNull();
  });
});

describe("what to start and stop", () => {
  it("starts new, stops removed, restarts on a changed signature, leaves the rest", () => {
    const d = diffRunning(
      [{ id: "a", sig: "1" }, { id: "b", sig: "2" }, { id: "c", sig: "9" }],
      [{ id: "b", sig: "2" }, { id: "c", sig: "3" }, { id: "gone", sig: "x" }],
    );
    expect(d.start.sort()).toEqual(["a", "c"]);
    expect(d.stop.sort()).toEqual(["c", "gone"]);
  });
  it("backs off exponentially to a cap", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((n) => backoffMs(n))).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
});

describe("ffmpeg arguments", () => {
  it("relay copies and never transcodes", () => {
    const a = relayArgs("rtmp://h/ingest/s", "rtmp://live.twitch.tv/app/k");
    expect(a).toContain("copy");
    expect(a).not.toContain("libx264");
    expect(a.slice(-3)).toEqual(["-f", "flv", "rtmp://live.twitch.tv/app/k"]);
  });
  it("ladder makes one output per rung with 2 second keyframes", () => {
    const rungs = [
      { suffix: "_low", width: 640, height: 360, videoKbps: 800, maxrateKbps: 880, bufsizeKbps: 1600, audioKbps: 96 },
      { suffix: "_hi", width: 1280, height: 720, videoKbps: 2800, maxrateKbps: 3080, bufsizeKbps: 5600, audioKbps: 128 },
    ];
    const a = ladderArgs({ inputUrl: "rtmp://h/ingest/s", outBase: "rtmp://h/live/s", publishKey: "PK", rungs });
    expect(a.filter((x: string) => x === "libx264")).toHaveLength(2);
    expect(a).toContain("rtmp://h/live/s_low?key=PK");
    expect(a).toContain("rtmp://h/live/s_hi?key=PK");
    expect(a.join(" ")).toContain("split=2[s0][s1]");
    expect(a[a.indexOf("-g") + 1]).toBe("60");
    expect(a).toContain("0:a:0?");
  });
  it("tail scrubs keys out of ffmpeg output", () => {
    expect(tail("Error opening rtmp://h/live/s_low?key=SECRET123 failed")).not.toContain("SECRET123");
  });
});

describe("supervisor", () => {
  afterEach(() => vi.useRealTimers());

  function fakeSpawn() {
    const children: any[] = [];
    const fn = vi.fn((..._args: unknown[]) => {
      const c: any = new EventEmitter();
      c.stderr = new EventEmitter();
      c.kill = vi.fn(() => c.emit("close", 0));
      children.push(c);
      return c;
    });
    return { fn, children };
  }

  it("starts, reports running, restarts with backoff after a crash, and stops on removal", () => {
    vi.useFakeTimers();
    const { fn, children } = fakeSpawn();
    const seen: string[] = [];
    const sup = createSupervisor({ spawnFn: fn, onStatus: (id: string, s: string) => seen.push(`${id}:${s}`), log: () => {} });
    const desired = new Map([["d1", { sig: "k1", build: () => ["-i", "x"] }]]);
    sup.reconcile(desired);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(seen).toContain("d1:running");
    children[0].stderr.emit("data", Buffer.from("boom"));
    children[0].emit("close", 1);
    expect(seen).toContain("d1:retrying");
    vi.advanceTimersByTime(1999);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2);
    expect(fn).toHaveBeenCalledTimes(2);
    sup.reconcile(new Map());
    expect(children[1].kill).toHaveBeenCalled();
    expect(seen.at(-1)).toBe("d1:stopped");
    vi.advanceTimersByTime(120000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("restarts the process when the signature changes (a replaced key)", () => {
    vi.useFakeTimers();
    const { fn, children } = fakeSpawn();
    const sup = createSupervisor({ spawnFn: fn, onStatus: () => {}, log: () => {} });
    sup.reconcile(new Map([["d1", { sig: "old", build: () => ["a"] }]]));
    sup.reconcile(new Map([["d1", { sig: "new", build: () => ["b"] }]]));
    expect(children[0].kill).toHaveBeenCalled();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[1][1]).toEqual(["b"]);
  });

  it("waits instead of spawning when the source is not on air", () => {
    vi.useFakeTimers();
    const { fn } = fakeSpawn();
    let source: string[] | null = null;
    const seen: string[] = [];
    const sup = createSupervisor({ spawnFn: fn, onStatus: (_i: string, s: string) => seen.push(s), log: () => {} });
    sup.reconcile(new Map([["d1", { sig: "s", build: () => source }]]));
    expect(fn).not.toHaveBeenCalled();
    expect(seen).toContain("retrying");
    source = ["-i", "x"];
    vi.advanceTimersByTime(2100);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("supervisor sees fresh state", () => {
  it("a waiting process starts when a later poll says the source is on air", () => {
    vi.useFakeTimers();
    const fn = vi.fn((..._args: unknown[]) => {
      const c: any = new EventEmitter();
      c.stderr = new EventEmitter();
      c.kill = vi.fn();
      return c;
    });
    const sup = createSupervisor({ spawnFn: fn, onStatus: () => {}, log: () => {} });
    sup.reconcile(new Map([["d1", { sig: "s", build: () => null }]]));
    expect(fn).not.toHaveBeenCalled();
    // The next poll hands in a build that now finds the source.
    sup.reconcile(new Map([["d1", { sig: "s", build: () => ["-i", "x"] }]]));
    vi.advanceTimersByTime(2100);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
