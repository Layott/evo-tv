import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({ select: vi.fn(), insert: vi.fn(), delete: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db, schema: { waitlist: {} } }));
vi.mock("@/lib/email", () => ({ isEmailConfigured: () => true, sendEmail: vi.fn() }));

import { POST } from "@/app/api/waitlist/route";

describe("POST /api/waitlist", () => {
  it("refuses a request with no bot check before touching the database", async () => {
    const res = await POST(
      new NextRequest("http://test/api/waitlist", {
        method: "POST",
        body: JSON.stringify({ email: "a@example.com", username: "someone" }),
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("BOT_CHECK_REQUIRED");
    expect(db.select).not.toHaveBeenCalled();
  });
});
