import { describe, expect, it } from "vitest";

import { deletedLabel, restoredStreamMessage } from "@/lib/admin/soft-delete";

describe("deletedLabel", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("is empty for a row that is not deleted", () => {
    expect(deletedLabel(null, now)).toBe("");
    expect(deletedLabel(undefined, now)).toBe("");
  });

  it("says just now inside the first minute", () => {
    expect(deletedLabel(ago(20_000), now)).toBe("Deleted just now");
  });

  it("counts minutes, hours and days with the right plural", () => {
    expect(deletedLabel(ago(60_000), now)).toBe("Deleted 1 minute ago");
    expect(deletedLabel(ago(5 * 60_000), now)).toBe("Deleted 5 minutes ago");
    expect(deletedLabel(ago(3_600_000), now)).toBe("Deleted 1 hour ago");
    expect(deletedLabel(ago(3 * 3_600_000), now)).toBe("Deleted 3 hours ago");
    expect(deletedLabel(ago(2 * 86_400_000), now)).toBe("Deleted 2 days ago");
  });

  it("does not go negative on clock skew", () => {
    expect(deletedLabel(new Date(now + 5000).toISOString(), now)).toBe(
      "Deleted just now",
    );
  });
});

describe("restoredStreamMessage", () => {
  it("says whether the stream is the main channel again", () => {
    expect(restoredStreamMessage(true)).toContain("main channel again");
    expect(restoredStreamMessage(false)).toBe("Stream restored.");
  });
});
