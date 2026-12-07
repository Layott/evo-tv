/**
 * Restream destinations: platforms, presets and validation. Pure, shared by the
 * admin API (validates on write) and the admin screen (fills the ingest URL).
 */
export const PLATFORMS = ["twitch", "youtube", "kick", "tiktok", "custom"] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface PlatformPreset {
  platform: Platform;
  label: string;
  /** Prefilled ingest URL. Empty means the operator must paste the one the platform shows them. */
  ingestUrl: string;
  /** One sentence the screen shows under the field. Plain facts only. */
  hint: string;
}

export const PLATFORM_PRESETS: Record<Platform, PlatformPreset> = {
  twitch: {
    platform: "twitch",
    label: "Twitch",
    ingestUrl: "rtmp://live.twitch.tv/app",
    hint: "Stream key is in Twitch Creator Dashboard, Settings, Stream. Twitch may ask for a regional ingest for best results.",
  },
  youtube: {
    platform: "youtube",
    label: "YouTube",
    ingestUrl: "rtmp://a.rtmp.youtube.com/live2",
    hint: "Stream key is in YouTube Studio, Go live, Stream. The channel must be enabled for live streaming.",
  },
  kick: {
    platform: "kick",
    label: "Kick",
    ingestUrl: "rtmps://fa723fc1b171.global-contribute.live-video.net:443/app",
    hint: "Copy the Stream URL and Stream Key from Kick Creator Dashboard, Settings, Stream. Kick requires RTMPS.",
  },
  tiktok: {
    platform: "tiktok",
    label: "TikTok LIVE",
    ingestUrl: "",
    hint: "TikTok only issues a server URL and stream key to accounts eligible for LIVE streaming with a key. Paste both from LIVE Studio or the Go LIVE page. The key changes per session.",
  },
  custom: {
    platform: "custom",
    label: "Custom RTMP",
    ingestUrl: "",
    hint: "Any rtmp:// or rtmps:// server.",
  },
};

export function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}

const PRIVATE_V4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./, // link-local, the cloud metadata address 169.254.169.254
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier-grade NAT 100.64.0.0/10
  /^192\.0\.0\./,
  /^198\.1[89]\./, // benchmarking 198.18.0.0/15
  /^(22[4-9]|2[3-5]\d)\./, // multicast and reserved
];

/**
 * True for hosts that point inside a network: localhost, private, link-local
 * and reserved addresses, bare names, and every IPv6 form that is not a plain
 * global address. IPv4-mapped IPv6 (`::ffff:127.0.0.1`, which `new URL` turns
 * into `::ffff:7f00:1`) is refused outright rather than unpicked.
 */
export function isInternalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.includes(":")) {
    // Global unicast is 2000::/3. Everything else (::1, ::, ::ffff:x, fc00::/7, fe80::/10, multicast) is refused.
    if (!/^[23]/.test(h)) return true;
    // 2002:: is 6to4 and 64:ff9b:: is NAT64: both can embed a private IPv4 address.
    return /^2002:/.test(h);
  }
  // The `rtmp:` scheme is not a special scheme, so `new URL` leaves numeric hosts
  // as typed, and the resolver later reads `0177.0.0.1` as octal and
  // `0x7f000001` as hex. Only canonical dotted decimal counts as an address;
  // any other all-numeric spelling is refused.
  if (/^(0x[0-9a-f]*|\d+)(\.(0x[0-9a-f]*|\d+))*$/i.test(h)) {
    const m = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/.exec(h);
    if (!m || m.slice(1).some((p) => Number(p) > 255)) return true;
  }
  if (PRIVATE_V4.some((re) => re.test(h))) return true;
  // A single label with no dot ("nginx-rtmp") resolves on the compose network.
  if (!h.includes(".")) return true;
  return false;
}

export type IngestUrlResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * An ingest URL is `rtmp(s)://host[:port]/app`, no credentials, no query, no
 * spaces. The server pushes to it, so an address inside our own network is
 * refused unless `allowInternal` (local rehearsal only, `RESTREAM_ALLOW_INTERNAL`):
 * otherwise an admin could aim the relay at the database or the metadata service.
 */
export function validateIngestUrl(raw: unknown, opts: { allowInternal?: boolean } = {}): IngestUrlResult {
  if (typeof raw !== "string") return { ok: false, error: "Ingest URL is required" };
  const v = raw.trim().replace(/\/+$/, "");
  if (v.length === 0) return { ok: false, error: "Ingest URL is required" };
  if (v.length > 300) return { ok: false, error: "Ingest URL is too long" };
  if (/\s/.test(v)) return { ok: false, error: "Ingest URL must not contain spaces" };
  if (!/^rtmps?:\/\//i.test(v)) return { ok: false, error: "Ingest URL must start with rtmp:// or rtmps://" };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, error: "Ingest URL is not a valid address" };
  }
  if (u.username || u.password) return { ok: false, error: "Put the stream key in the key field, not in the URL" };
  if (u.search || u.hash) return { ok: false, error: "Ingest URL must not have a query or fragment" };
  if (!u.hostname) return { ok: false, error: "Ingest URL needs a host" };
  if (!opts.allowInternal && isInternalHost(u.hostname)) {
    return { ok: false, error: "Ingest URL must be a public host" };
  }
  return { ok: true, url: v };
}

export type StreamKeyResult = { ok: true; key: string } | { ok: false; error: string };

export function validateDestinationKey(raw: unknown): StreamKeyResult {
  if (typeof raw !== "string") return { ok: false, error: "Stream key is required" };
  const v = raw.trim();
  if (v.length < 4) return { ok: false, error: "Stream key is too short" };
  if (v.length > 500) return { ok: false, error: "Stream key is too long" };
  // The key is appended to a URL and passed as one ffmpeg argument. Whitespace
  // and control characters can only be a paste mistake.
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: "Stream key must not contain spaces or line breaks" };
  return { ok: true, key: v };
}

/** The last four characters, the only part of a saved key the screen ever shows. */
export function keyLast4(key: string): string {
  return key.slice(-4);
}

/** The address ffmpeg pushes to: ingest URL plus the key as the final path segment. */
export function buildPushUrl(ingestUrl: string, key: string): string {
  return `${ingestUrl.replace(/\/+$/, "")}/${key}`;
}
