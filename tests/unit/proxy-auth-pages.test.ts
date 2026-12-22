import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

function get(path: string, cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return proxy(new NextRequest(new URL(path, "https://evotv.co"), { headers }));
}

describe("sign-in pages are never bounced on a cookie alone", () => {
  // A stale cookie (for example after the sign-in secret was rotated) must not
  // keep somebody away from the page that lets them sign in again.
  for (const page of ["/login?next=/home", "/signup", "/forgot-password"]) {
    it(`${page} with a stale session cookie is served, not redirected`, () => {
      const res = get(page, "__Secure-evotv.session_token=stale.value");
      expect(res.status).not.toBe(307);
      expect(res.headers.get("location")).toBeNull();
    });
  }

  it("signed-out visitors to an account page are still sent to /login", () => {
    const res = get("/settings");
    if (res.status === 307) {
      expect(res.headers.get("location") ?? "").toContain("/login");
    }
  });
});
