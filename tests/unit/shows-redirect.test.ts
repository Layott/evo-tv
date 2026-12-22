import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * /shows/<slug> redirects to the show page, and must never catch the posters
 * and trailers served from public/shows/. On 22 December 2026 it did, and every
 * poster and trailer on evotv.co answered 308 to a page that does not exist.
 */
describe("the /shows/<slug> redirect", async () => {
  const config = (await import("../../next.config.mjs")).default as {
    redirects: () => Promise<{ source: string; destination: string }[]>;
  };
  const rule = (await config.redirects()).find((r) => r.source.startsWith("/shows/"));
  // "/shows/:slug([a-z0-9-]+)" -> /^[a-z0-9-]+$/
  const inner = /\(([^)]+)\)$/.exec(rule?.source ?? "")?.[1];
  const matches = (segment: string) => (inner ? new RegExp(`^(?:${inner})$`).test(segment) : true);

  it("exists and names its characters", () => {
    expect(rule?.destination).toBe("/show/:slug");
    expect(inner).toBeTruthy();
  });

  it("takes show slugs", () => {
    for (const slug of ["m-pro-league", "otaku-and-chillz", "sucres-space", "wree"]) expect(matches(slug)).toBe(true);
  });

  it("leaves every file in public/shows alone", () => {
    const files = readdirSync(path.resolve(__dirname, "../../public/shows"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(matches(f), f).toBe(false);
  });
});

describe("show artwork addresses", async () => {
  const { originalShows } = await import("@/lib/epg/artwork");
  const { existsSync } = await import("node:fs");
  const files = originalShows().flatMap((a) => [a.poster, a.posterSmall, a.trailer].filter((x): x is string => Boolean(x)));

  it("carry a version, so a redirect a browser stored for the bare address is skipped", () => {
    for (const f of files) expect(f, f).toMatch(/\?v=\w+$/);
  });

  it("point at files that exist in public/", () => {
    for (const f of files) expect(existsSync(path.resolve(__dirname, "../../public" + f.split("?")[0])), f).toBe(true);
  });
});
