import { afterEach, describe, expect, it, vi } from "vitest";
import { issueChallenge, verifyBotCheck } from "@/lib/bot-check";
import { solveBotCheck } from "@/lib/bot-check/client";

afterEach(() => vi.unstubAllGlobals());

describe("solveBotCheck", () => {
  it("produces a header the server accepts", { timeout: 60_000 }, async () => {
    vi.stubGlobal("fetch", async () => Response.json({ status: "ok", data: await issueChallenge() }));
    expect(await verifyBotCheck(await solveBotCheck())).toEqual({ ok: true });
  });
});
