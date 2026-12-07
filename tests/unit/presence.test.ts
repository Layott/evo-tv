import { describe, it, expect } from "vitest";
import { shouldTouch, newestIso, PRESENCE_TOUCH_MS } from "@/lib/auth/presence-rules";

const now = new Date("2026-12-07T12:00:00Z");

describe("shouldTouch", () => {
  it("touches when never seen", () => {
    expect(shouldTouch(null, now)).toBe(true);
    expect(shouldTouch(undefined, now)).toBe(true);
  });
  it("skips inside the window", () => {
    expect(shouldTouch(new Date(now.getTime() - 60_000), now)).toBe(false);
    expect(shouldTouch(new Date(now.getTime() - PRESENCE_TOUCH_MS + 1), now)).toBe(false);
  });
  it("touches at and after the window", () => {
    expect(shouldTouch(new Date(now.getTime() - PRESENCE_TOUCH_MS), now)).toBe(true);
    expect(shouldTouch(new Date(now.getTime() - 3_600_000), now)).toBe(true);
  });
  it("touches on an invalid date", () => {
    expect(shouldTouch(new Date("nope"), now)).toBe(true);
  });
});

describe("newestIso", () => {
  it("is null when both absent", () => {
    expect(newestIso(null, undefined)).toBeNull();
  });
  it("returns the only one present", () => {
    expect(newestIso("2026-12-07T11:00:00Z", null)).toBe("2026-12-07T11:00:00.000Z");
    expect(newestIso(null, "2026-12-07 10:00:00+00")).toBe("2026-12-07T10:00:00.000Z");
  });
  it("returns the later", () => {
    expect(newestIso("2026-12-07T11:55:00Z", "2026-12-07T11:00:00Z")).toBe("2026-12-07T11:55:00.000Z");
    expect(newestIso("2026-12-07T10:00:00Z", "2026-12-07T11:00:00Z")).toBe("2026-12-07T11:00:00.000Z");
  });
});
