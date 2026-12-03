import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isRtmpIngestConfigured, rtmpIngestServer } from "@/lib/video/ingest-address";

/**
 * Every address EVO TV shows or calls has one owner, and nothing else reads
 * the variable behind it with a fallback of its own.
 *
 * Found on 30 November 2026, rebuilding on a new droplet: the RTMP ingest
 * address was read in three backend files and invented a fourth time in the
 * app (`rtmps://ingest.evotv.tv/live`, a domain that never existed); the auth
 * base fell back to `evo-tv.vercel.app` in one route and `localhost` in
 * another; the waitlist fell back to `evotv.vercel.app`; the API docs page
 * showed `api.evo.tv/v1`. Each copy was right once and silently wrong after a
 * move. This checker fails the build when one comes back.
 */

const ROOT = path.resolve(__dirname, "../..");
const SCAN_DIRS = ["app", "lib", "components"];
const CODE = /\.(ts|tsx|js|mjs)$/;

/** Who may read each variable, with the reason. */
const OWNERS: Record<string, string[]> = {
  RTMP_INGEST_URL: ["lib/video/ingest-address.ts"],
  // lib/video/playback-url.ts prefers NEXT_PUBLIC_APP_URL and falls back to an
  // empty origin on purpose (the website resolves it against itself).
  BETTER_AUTH_URL: ["lib/auth/index.ts", "lib/video/playback-url.ts"],
};

/** Hosts that no longer exist (or never did). */
const DEAD_HOSTS = /\b(?:evo-tv\.vercel\.app|evotv\.vercel\.app|evotv-app\.vercel\.app|api\.evo\.tv|ingest\.evotv\.tv)\b/;

interface SourceFile {
  path: string;
  content: string;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

export function findAddressViolations(files: SourceFile[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const code = stripComments(file.content);
    for (const [envVar, owners] of Object.entries(OWNERS)) {
      if (owners.includes(file.path)) continue;
      if (new RegExp(`process\\.env\\.${envVar}\\b`).test(code)) {
        out.push(`${file.path}: reads ${envVar}; ask ${owners[0]} instead`);
      }
    }
    const dead = DEAD_HOSTS.exec(code);
    if (dead) out.push(`${file.path}: uses ${dead[0]}, a host that does not exist`);
  }
  return out;
}

function walk(dir: string, rel: string, acc: SourceFile[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const abs = path.join(dir, entry.name);
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(abs, relPath, acc);
    else if (CODE.test(entry.name)) acc.push({ path: relPath, content: fs.readFileSync(abs, "utf8") });
  }
}

describe("address owners: the checker catches what it should (fixtures)", () => {
  it("flags a route reading RTMP_INGEST_URL or BETTER_AUTH_URL itself", () => {
    const v = findAddressViolations([
      { path: "app/api/x/route.ts", content: 'const s = process.env.RTMP_INGEST_URL ?? "rtmp://localhost";' },
      { path: "app/api/y/route.ts", content: "const b = process.env.BETTER_AUTH_URL;" },
    ]);
    expect(v).toHaveLength(2);
  });

  it("flags a dead host in code but not in a comment", () => {
    const v = findAddressViolations([
      { path: "lib/a.ts", content: 'const SITE = "https://evotv.vercel.app";' },
      { path: "lib/b.ts", content: "// it used to be https://evo-tv.vercel.app\nconst x = 1;" },
      { path: "components/c.tsx", content: "{`curl https://api.evo.tv/v1/streams`}" },
    ]);
    expect(v).toEqual([
      expect.stringContaining("lib/a.ts"),
      expect.stringContaining("components/c.tsx"),
    ]);
  });

  it("passes the owners", () => {
    const v = findAddressViolations([
      { path: "lib/video/ingest-address.ts", content: "return process.env.RTMP_INGEST_URL?.trim();" },
      { path: "lib/auth/index.ts", content: "process.env.BETTER_AUTH_URL ?? 'http://localhost:3060'" },
    ]);
    expect(v).toEqual([]);
  });
});

describe("address owners: the real tree", () => {
  it("has no second reader of an owned address and no dead host", () => {
    const files: SourceFile[] = [];
    for (const d of SCAN_DIRS) walk(path.join(ROOT, d), d, files);
    expect(files.length).toBeGreaterThan(100);
    expect(findAddressViolations(files)).toEqual([]);
  });
});

describe("rtmpIngestServer", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("returns the configured server and says it is configured", () => {
    vi.stubEnv("RTMP_INGEST_URL", "rtmp://209.38.177.58:1935/live");
    expect(isRtmpIngestConfigured()).toBe(true);
    expect(rtmpIngestServer()).toBe("rtmp://209.38.177.58:1935/live");
  });

  it("is not configured when unset or blank, and only then falls back to localhost", () => {
    vi.stubEnv("RTMP_INGEST_URL", "  ");
    expect(isRtmpIngestConfigured()).toBe(false);
    expect(rtmpIngestServer()).toBe("rtmp://localhost:1935/live");
  });
});
