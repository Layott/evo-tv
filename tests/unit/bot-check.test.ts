import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { issueChallenge, verifyBotCheck } from "@/lib/bot-check";
import { requireBotCheck } from "@/lib/auth/bot-check-hook";

const encode = (payload: object) => Buffer.from(JSON.stringify(payload)).toString("base64");

/**
 * The same search the browser does, but synchronous: WebCrypto one hash at a
 * time takes seconds per solve when the whole suite runs in parallel.
 */
function findNumber(salt: string, challenge: string, max: number): number {
  for (let n = 0; n <= max; n++) {
    if (createHash("sha256").update(salt + n).digest("hex") === challenge) return n;
  }
  throw new Error("no solution");
}

async function solved() {
  const c = await issueChallenge();
  return {
    algorithm: c.algorithm,
    challenge: c.challenge,
    number: findNumber(c.salt, c.challenge, c.maxnumber),
    salt: c.salt,
    signature: c.signature,
  };
}

afterEach(() => vi.useRealTimers());

describe("verifyBotCheck", () => {
  it("passes a real solution", async () => {
    expect(await verifyBotCheck(encode(await solved()))).toEqual({ ok: true });
  });

  it("asks for one when the header is missing", async () => {
    expect(await verifyBotCheck(null)).toEqual({ ok: false, code: "BOT_CHECK_REQUIRED" });
    expect(await verifyBotCheck("")).toEqual({ ok: false, code: "BOT_CHECK_REQUIRED" });
  });

  it("fails a tampered number", async () => {
    const p = await solved();
    expect(await verifyBotCheck(encode({ ...p, number: p.number + 1 }))).toEqual({
      ok: false,
      code: "BOT_CHECK_FAILED",
    });
  });

  it("fails a signature that is not ours", async () => {
    const p = await solved();
    for (const signature of ["0".repeat(64), "short"]) {
      expect((await verifyBotCheck(encode({ ...p, signature }))).ok).toBe(false);
    }
  });

  it("fails an expired challenge", async () => {
    const header = encode(await solved());
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    expect(await verifyBotCheck(header)).toEqual({ ok: false, code: "BOT_CHECK_FAILED" });
  });

  it("fails a salt whose expiry was pushed forward", async () => {
    const p = await solved();
    const salt = p.salt.replace(/expires=\d+/, "expires=9999999999");
    expect(salt).not.toBe(p.salt);
    expect((await verifyBotCheck(encode({ ...p, salt }))).ok).toBe(false);
  });

  it("accepts a solution once", async () => {
    const header = encode(await solved());
    expect((await verifyBotCheck(header)).ok).toBe(true);
    expect(await verifyBotCheck(header)).toEqual({ ok: false, code: "BOT_CHECK_FAILED" });
  });

  it("fails junk", async () => {
    expect((await verifyBotCheck("not-base64-json")).ok).toBe(false);
    expect((await verifyBotCheck("x".repeat(5000))).ok).toBe(false);
  });
});

describe("requireBotCheck", () => {
  it("refuses sign-up without the header, with the code", async () => {
    await expect(requireBotCheck("/sign-up/email", null)).rejects.toMatchObject({
      body: { status: "error", code: "BOT_CHECK_REQUIRED" },
    });
  });

  it("lets a solved sign-up through", async () => {
    await expect(
      requireBotCheck("/sign-up/email", encode(await solved())),
    ).resolves.toBeUndefined();
  });

  it("leaves sign-in alone", async () => {
    await expect(requireBotCheck("/sign-in/email", null)).resolves.toBeUndefined();
  });
});
