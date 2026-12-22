/** Reads Caddy's JSON access lines. Pure. */

export interface EdgeHit {
  /** Named by the playback token in the address, or null when the line carries none that is genuine. */
  userId: string | null;
  ip: string;
  userAgent: string;
  segments: number;
  playlists: number;
  from: number;
  at: number;
}

const TOKEN_IN_PATH = /^\/hls\/t\/([^/]+)\//;

/**
 * Caddy's JSON access lines, added up per account, address and client. Lines that are not video requests are skipped.
 * `accountOf` reads the playback token in a segment's address (lib/access/token.ts).
 */
export function parseEdgeLog(text: string, accountOf: (token: string) => string | null = () => null): EdgeHit[] {
  const hits = new Map<string, EdgeHit>();
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let entry: {
      ts?: number | string;
      status?: number;
      request?: { client_ip?: string; remote_ip?: string; method?: string; uri?: string; headers?: Record<string, string[]> };
    };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const request = entry.request;
    const ip = request?.client_ip ?? request?.remote_ip;
    const path = request?.uri?.split("?")[0] ?? "";
    const segment = path.endsWith(".ts");
    if (!ip || request?.method !== "GET" || (entry.status ?? 500) >= 400 || !(segment || path.endsWith(".m3u8"))) continue;
    const when = typeof entry.ts === "number" ? entry.ts * 1000 : Date.parse(String(entry.ts));
    if (!Number.isFinite(when)) continue;
    const userAgent = request.headers?.["User-Agent"]?.[0] ?? "";
    const token = TOKEN_IN_PATH.exec(path)?.[1];
    const userId = token ? accountOf(token) : null;
    const key = `${userId ?? ""}\n${ip}\n${userAgent}`;
    const hit = hits.get(key) ?? { userId, ip, userAgent, segments: 0, playlists: 0, from: when, at: when };
    if (segment) hit.segments++;
    else hit.playlists++;
    hit.from = Math.min(hit.from, when);
    hit.at = Math.max(hit.at, when);
    hits.set(key, hit);
  }
  return [...hits.values()];
}
