import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A form that posts with a bot check fetches the challenge before the tap (F10).
 * There is no DOM in this test runner, so this reads the two forms; the
 * prefetch itself is covered in bot-check-client.test.ts.
 */
const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");

describe("forms that need a bot check prepare it early", () => {
  it.each(["components/reviews/review-form.tsx", "components/auth/sign-in-screen.tsx"])("%s", (path) => {
    expect(source(path)).toMatch(/prepareBotCheck\(\)/);
    expect(source(path)).toMatch(/onFocus=/);
  });
});
