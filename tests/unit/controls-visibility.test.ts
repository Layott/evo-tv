import { describe, expect, it } from "vitest";

import { overlaysVisible } from "@/lib/video/controls-visibility";

describe("overlaysVisible", () => {
  it("shows after an interaction while playing", () => {
    expect(overlaysVisible(true, true)).toBe(true);
  });
  it("hides after the idle delay while playing", () => {
    expect(overlaysVisible(false, true)).toBe(false);
  });
  it("is always shown while paused", () => {
    expect(overlaysVisible(false, false)).toBe(true);
    expect(overlaysVisible(true, false)).toBe(true);
  });
});
