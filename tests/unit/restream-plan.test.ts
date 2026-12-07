import { describe, expect, it } from "vitest";
import { destinationsToRelay, ladderToRun, redactSecrets, streamIsRelayable, type PlanDestination, type PlanStream } from "@/lib/restream/plan";
import { isValidRungSelection, normaliseRungSelection, rungEncodeFor, RUNGS } from "@/lib/video/rungs";
import { isAgentRequest, isLadderPublishKey } from "@/lib/restream/agent-auth";

const stream = (o: Partial<PlanStream> = {}): PlanStream => ({
  id: "stream_a",
  isLive: true,
  deletedAt: null,
  ingestKind: "rtmp",
  serverLadderEnabled: false,
  serverLadderRungs: null,
  ...o,
});
const dest = (o: Partial<PlanDestination> = {}): PlanDestination => ({
  id: "dest_1",
  streamId: "stream_a",
  platform: "twitch",
  label: "Twitch",
  ingestUrl: "rtmp://live.twitch.tv/app",
  enabled: true,
  ...o,
});

describe("which destinations the relay runs", () => {
  it("runs enabled destinations of live rtmp streams", () => {
    expect(destinationsToRelay([stream()], [dest()]).map((d) => d.id)).toEqual(["dest_1"]);
  });
  it("drops a disabled destination, which is how switching one off stops it", () => {
    const out = destinationsToRelay([stream()], [dest(), dest({ id: "dest_2", enabled: false })]);
    expect(out.map((d) => d.id)).toEqual(["dest_1"]);
  });
  it("runs nothing for a stream that is off air, deleted, or not on our ingest", () => {
    expect(destinationsToRelay([stream({ isLive: false })], [dest()])).toEqual([]);
    expect(destinationsToRelay([stream({ deletedAt: "2026-12-01" })], [dest()])).toEqual([]);
    expect(destinationsToRelay([stream({ ingestKind: "cloudflare" })], [dest()])).toEqual([]);
    expect(destinationsToRelay([stream({ ingestKind: "manual" })], [dest()])).toEqual([]);
    expect(streamIsRelayable(stream())).toBe(true);
  });
  it("ignores destinations of streams not in the live list", () => {
    expect(destinationsToRelay([stream()], [dest({ streamId: "stream_other" })])).toEqual([]);
  });
});

describe("rung selection", () => {
  it("keeps ladder order and drops unknown values", () => {
    expect(normaliseRungSelection(["_hi", "_low", "_bogus"])).toEqual(["_low", "_hi"]);
  });
  it("falls back to the whole ladder rather than to nothing", () => {
    expect(normaliseRungSelection([])).toEqual(RUNGS.map((r) => r.suffix));
    expect(normaliseRungSelection(null)).toEqual(RUNGS.map((r) => r.suffix));
    expect(normaliseRungSelection(["x"])).toEqual(RUNGS.map((r) => r.suffix));
  });
  it("validates strictly on write", () => {
    expect(isValidRungSelection(["_low", "_fhd"])).toBe(true);
    expect(isValidRungSelection([])).toBe(false);
    expect(isValidRungSelection(["_low", "_x"])).toBe(false);
    expect(isValidRungSelection("_low")).toBe(false);
  });
  it("encoder settings come from the advertised ladder", () => {
    const [low, , , fhd] = rungEncodeFor(["_low", "_mid", "_hi", "_fhd"]);
    expect(low).toMatchObject({ suffix: "_low", width: 640, height: 360, videoKbps: 800, audioKbps: 96, maxrateKbps: 880, bufsizeKbps: 800 });
    expect(fhd).toMatchObject({ suffix: "_fhd", width: 1920, height: 1080, videoKbps: 5000 });
  });
  it("the transcoder is planned only for live streams with the ladder on", () => {
    const plan = ladderToRun([
      stream({ id: "a", serverLadderEnabled: true, serverLadderRungs: ["_mid", "_low"] }),
      stream({ id: "b", serverLadderEnabled: false }),
      stream({ id: "c", serverLadderEnabled: true, isLive: false }),
    ]);
    expect(plan.map((p) => p.streamId)).toEqual(["a"]);
    expect(plan[0].rungs.map((r) => r.suffix)).toEqual(["_low", "_mid"]);
  });
});

describe("secrets", () => {
  it("scrubs keys out of error text", () => {
    expect(redactSecrets("failed rtmp://x.com/app/SECRETKEY1 now", ["SECRETKEY1"])).toBe("failed rtmp://x.com/app/[key] now");
    expect(redactSecrets("abc", ["a"])).toBe("abc");
  });
  it("agent and publish secrets are checked exactly, and short secrets never authorise", () => {
    const s = "0123456789abcdef0123";
    expect(isAgentRequest(`Bearer ${s}`, s)).toBe(true);
    expect(isAgentRequest(`Bearer ${s}x`, s)).toBe(false);
    expect(isAgentRequest(null, s)).toBe(false);
    expect(isAgentRequest("Bearer short", "short")).toBe(false);
    expect(isAgentRequest(`Bearer ${s}`, undefined)).toBe(false);
    expect(isLadderPublishKey(s, s)).toBe(true);
    expect(isLadderPublishKey("nope", s)).toBe(false);
    expect(isLadderPublishKey(null, s)).toBe(false);
    expect(isLadderPublishKey(s, "")).toBe(false);
  });
});

import { rtmpLadderInputServer } from "@/lib/video/ingest-address";
describe("ladder input address", () => {
  it("swaps the live application for ingest", () => {
    expect(rtmpLadderInputServer("rtmp://ingest.evotv.co:1935/live")).toBe("rtmp://ingest.evotv.co:1935/ingest");
    expect(rtmpLadderInputServer("rtmp://localhost:1935/live/")).toBe("rtmp://localhost:1935/ingest");
  });
});
