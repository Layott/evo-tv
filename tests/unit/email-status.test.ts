import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const rows = vi.hoisted(() => ({ value: [] as { id: string }[] }));
vi.mock("@/lib/db", () => ({
  schema: { user: { id: "id", email: "email" } },
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => rows.value }) }) }) },
}));

import { POST } from "@/app/api/account/email-status/route";
import { resetLimits } from "@/lib/playout/rate-limit";

const ask = (email: unknown) =>
  POST(
    new NextRequest("http://test/api/account/email-status", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9" },
      body: JSON.stringify({ email }),
    }),
  );

beforeEach(() => {
  resetLimits();
  rows.value = [];
});

describe("POST /api/account/email-status", () => {
  it("says whether the address has an account", async () => {
    expect((await (await ask("a@example.com")).json()).data).toEqual({ exists: false });
    rows.value = [{ id: "user_1" }];
    expect((await (await ask("A@Example.com ")).json()).data).toEqual({ exists: true });
  });

  it("refuses junk with a code", async () => {
    const res = await ask("not an email");
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("VALIDATION_FAILED");
  });

  it("stops the eleventh try in a minute", async () => {
    for (let i = 0; i < 10; i++) expect((await ask("a@example.com")).status).toBe(200);
    const res = await ask("a@example.com");
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("RATE_LIMITED");
  });
});
