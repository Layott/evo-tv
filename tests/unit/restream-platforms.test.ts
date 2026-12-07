import { describe, expect, it } from "vitest";
import {
  PLATFORMS,
  PLATFORM_PRESETS,
  buildPushUrl,
  isInternalHost,
  keyLast4,
  validateDestinationKey,
  validateIngestUrl,
} from "@/lib/restream/platforms";
import { redactSecrets as redactAudit } from "@/lib/api/audit-diff";

describe("platform presets", () => {
  it("has a preset for every platform and each preset is itself a valid public URL or empty", () => {
    for (const p of PLATFORMS) {
      const preset = PLATFORM_PRESETS[p];
      expect(preset.platform).toBe(p);
      if (preset.ingestUrl) expect(validateIngestUrl(preset.ingestUrl).ok).toBe(true);
    }
    expect(PLATFORM_PRESETS.twitch.ingestUrl).toBe("rtmp://live.twitch.tv/app");
    expect(PLATFORM_PRESETS.youtube.ingestUrl).toBe("rtmp://a.rtmp.youtube.com/live2");
    expect(PLATFORM_PRESETS.kick.ingestUrl.startsWith("rtmps://")).toBe(true);
    // TikTok keys are per session, so there is no fixed URL to prefill.
    expect(PLATFORM_PRESETS.tiktok.ingestUrl).toBe("");
  });
});

describe("validateIngestUrl", () => {
  it("accepts rtmp and rtmps and trims a trailing slash", () => {
    expect(validateIngestUrl(" rtmp://live.twitch.tv/app/ ")).toEqual({ ok: true, url: "rtmp://live.twitch.tv/app" });
    expect(validateIngestUrl("rtmps://example.com:443/app").ok).toBe(true);
  });

  it("refuses other schemes, spaces, credentials, queries and empties", () => {
    for (const bad of ["", "   ", "http://example.com/app", "ftp://x.com/a", "rtmp://exa mple.com/app", "rtmp://user:pw@example.com/app", "rtmp://example.com/app?x=1", "rtmp://", "live.twitch.tv/app"]) {
      expect(validateIngestUrl(bad).ok, bad).toBe(false);
    }
    expect(validateIngestUrl(42).ok).toBe(false);
  });

  it("refuses addresses inside a network unless allowed", () => {
    for (const bad of ["rtmp://localhost/app", "rtmp://127.0.0.1/app", "rtmp://10.0.0.5/app", "rtmp://192.168.1.2/app", "rtmp://172.20.0.3/app", "rtmp://169.254.169.254/app", "rtmp://nginx-rtmp/app", "rtmp://[::1]/app", "rtmp://db.internal/app"]) {
      expect(validateIngestUrl(bad).ok, bad).toBe(false);
    }
    expect(validateIngestUrl("rtmp://127.0.0.1:19350/app", { allowInternal: true }).ok).toBe(true);
    expect(isInternalHost("fcdn.example.com")).toBe(false);
    expect(isInternalHost("8.8.8.8")).toBe(false);
    expect(isInternalHost("172.32.0.1")).toBe(false);
  });
});

describe("destination keys", () => {
  it("validates length and characters", () => {
    expect(validateDestinationKey("live_123_abc")).toEqual({ ok: true, key: "live_123_abc" });
    expect(validateDestinationKey("abc").ok).toBe(false);
    expect(validateDestinationKey("has space").ok).toBe(false);
    expect(validateDestinationKey("line\nbreak").ok).toBe(false);
    expect(validateDestinationKey("x".repeat(501)).ok).toBe(false);
    expect(validateDestinationKey(undefined).ok).toBe(false);
  });

  it("shows only the last four characters and builds the push address", () => {
    expect(keyLast4("live_123_abcd")).toBe("abcd");
    expect(buildPushUrl("rtmp://live.twitch.tv/app/", "k1")).toBe("rtmp://live.twitch.tv/app/k1");
  });

  it("the audit writer redacts the field the routes use for the key", () => {
    const out = redactAudit({ streamKey: "v1:iv:tag:ct", ingestUrl: "rtmp://x.com/app" });
    expect(out.streamKey).toBe("[redacted]");
    expect(out.ingestUrl).toBe("rtmp://x.com/app");
  });
});

describe("validateIngestUrl, the forms a simple regex misses", () => {
  it("refuses mapped IPv6, odd IPv4 spellings, trailing dots, CGNAT and reserved ranges", () => {
    for (const bad of [
      "rtmp://[::ffff:127.0.0.1]/app",
      "rtmp://[::ffff:169.254.169.254]/app",
      "rtmp://[64:ff9b::7f00:1]/app",
      "rtmp://[2002:7f00:1::]/app",
      "rtmp://2130706433/app",
      "rtmp://0x7f000001/app",
      "rtmp://0177.0.0.1/app",
      "rtmp://localhost./app",
      "rtmp://100.64.0.1/app",
      "rtmp://198.18.0.1/app",
      "rtmp://224.0.0.1/app",
      "rtmp://0.0.0.0/app",
      "rtmp://[fe80::1]/app",
      "rtmp://[fd00::1]/app",
    ]) {
      expect(validateIngestUrl(bad).ok, bad).toBe(false);
    }
  });
  it("still accepts public hosts and public IPv6", () => {
    expect(validateIngestUrl("rtmp://203.0.113.9/app").ok).toBe(true);
    expect(validateIngestUrl("rtmp://[2606:4700::1111]/app").ok).toBe(true);
    expect(isInternalHost("a.rtmp.youtube.com")).toBe(false);
  });
});
