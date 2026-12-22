import { describe, expect, it } from "vitest";
import { clientIp } from "@/lib/http/client-ip";

const headers = (map: Record<string, string>) => ({ get: (k: string) => map[k] ?? null });

describe("clientIp", () => {
  it("reads the visitor behind Cloudflare", () => {
    for (const edge of ["162.158.10.4", "2606:4700::1"]) {
      expect(clientIp(headers({ "x-forwarded-for": edge, "cf-connecting-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    }
  });

  it("ignores cf-connecting-ip from anyone who is not Cloudflare", () => {
    expect(clientIp(headers({ "x-forwarded-for": "198.51.100.7", "cf-connecting-ip": "203.0.113.9" }))).toBe("198.51.100.7");
  });

  it("keeps the peer when there is nothing better", () => {
    expect(clientIp(headers({ "x-real-ip": "9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(headers({}))).toBeNull();
  });
});
