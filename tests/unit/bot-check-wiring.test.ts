import { afterEach, describe, expect, it, vi } from "vitest";

// Any use of the database fails the test: the refusal has to come before it.
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get() {
        throw new Error("database touched");
      },
    },
  ),
}));

import { auth, AUTH_BASE_URL } from "@/lib/auth";
import { issueChallenge } from "@/lib/bot-check";

afterEach(() => vi.unstubAllEnvs());

describe("sign-up through Better Auth", () => {
  it("is refused without the header, before the database", async () => {
    const res = await auth.handler(
      new Request(`${AUTH_BASE_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: AUTH_BASE_URL },
        body: JSON.stringify({ email: "a@example.com", password: "longenough1", name: "a" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "BOT_CHECK_REQUIRED" });
  });
});

describe("the signing key", () => {
  it("fails closed in production without the auth secret", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "");
    await expect(issueChallenge()).rejects.toThrow("AUTH_SECRET");
  });
});
