import { describe, expect, it } from "vitest";
import { isRecordable, recordDecision, recordingStoragePrefix, replayTitleFor } from "@/lib/recordings/policy";

const channel = { ingestKind: "rtmp", isMainChannel: false, replaysEnabled: true, deletedAt: null };

describe("who is recorded (owner, 22 December 2026)", () => {
  it("records an ordinary channel that broadcasts over RTMP", () => {
    expect(recordDecision(channel)).toEqual({ record: true });
    expect(isRecordable(channel)).toBe(true);
  });

  it("never records the 24/7 main channel, even with replays switched on", () => {
    expect(recordDecision({ ...channel, isMainChannel: true })).toEqual({ record: false, reason: "main_channel" });
    expect(recordDecision({ ...channel, isMainChannel: true, replaysEnabled: true }).record).toBe(false);
  });

  it("respects the per-channel switch", () => {
    expect(recordDecision({ ...channel, replaysEnabled: false })).toEqual({ record: false, reason: "replays_off" });
  });

  it("records only our own RTMP output, which is what exists on disk to copy", () => {
    expect(recordDecision({ ...channel, ingestKind: "cloudflare" })).toEqual({ record: false, reason: "not_rtmp" });
    expect(recordDecision({ ...channel, ingestKind: "manual" })).toEqual({ record: false, reason: "not_rtmp" });
  });

  it("never records a deleted channel", () => {
    expect(recordDecision({ ...channel, deletedAt: "2026-12-01T00:00:00.000Z" }).record).toBe(false);
  });
});

describe("replay title and storage", () => {
  it("names the replay after the channel and the day in Lagos", () => {
    expect(replayTitleFor("EVO Anime Live", "2026-12-22T15:00:00.000Z")).toBe("EVO Anime Live, 22 December 2026");
  });

  it("uses the Lagos day, not the UTC day, for a broadcast that starts just before UTC midnight", () => {
    // 23:30 UTC on the 21st is 00:30 on the 22nd in Lagos.
    expect(replayTitleFor("Late Show", "2026-12-21T23:30:00.000Z")).toBe("Late Show, 22 December 2026");
  });

  it("trims the channel title", () => {
    expect(replayTitleFor("  Spaced  ", "2026-12-22T12:00:00.000Z")).toBe("Spaced, 22 December 2026");
  });

  it("keeps every recording in its own folder", () => {
    expect(recordingStoragePrefix("rec_abc")).toBe("recordings/rec_abc");
  });
});
