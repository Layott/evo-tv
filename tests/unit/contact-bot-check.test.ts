import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/email", () => ({ isEmailConfigured: () => true, sendEmail }));

import { POST } from "@/app/api/contact/route";

describe("POST /api/contact", () => {
  it("refuses a request with no bot check and sends nothing", async () => {
    const res = await POST(
      new NextRequest("http://test/api/contact", {
        method: "POST",
        body: JSON.stringify({ name: "Someone", email: "a@example.com", message: "Hello there" }),
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("BOT_CHECK_REQUIRED");
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
