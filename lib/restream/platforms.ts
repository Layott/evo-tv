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
  /^169\.254\./,
  /^0\./,
];

/** True for hosts that point inside a network: localhost, private and link-local addresses, bare names. */
export function isInternalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.includes(":")) return h === "::1" || h === "::" || /^(fc|fd|fe80)/.test(h);
  if (PRIVATE_V4.some((re) => re.test(h))) return true;
  // A single label with no dot ("nginx-rtmp") resolves on the compose network.
  if (!h.includes(".") && !h.includes(":")) return true;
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
