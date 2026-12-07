// Pure decisions for the restream relay and the transcoder. No I/O in here, so
// tests/unit/restream-agent.test.ts can run every one of them.

/** Streams nginx-rtmp says are being published right now, from its /stat XML. */
export function parseStat(xml) {
  const out = [];
  for (const app of String(xml).matchAll(/<application>([\s\S]*?)<\/application>/g)) {
    const appName = /<name>([^<]*)<\/name>/.exec(app[1])?.[1];
    if (!appName) continue;
    for (const s of app[1].matchAll(/<stream>([\s\S]*?)<\/stream>/g)) {
      const name = /<name>([^<]*)<\/name>/.exec(s[1])?.[1];
      // A <publishing/> element marks the publisher, as opposed to a player.
      if (name && /<publishing\s*\/>/.test(s[1])) out.push({ app: appName, name });
    }
  }
  return out;
}

const RUNG_ORDER = ["_fhd", "_hi", "_mid", "_low"];

/**
 * Which published stream to forward for a broadcast.
 *
 * The untouched input in `ingest` first (best quality, and the only copy when
 * the server makes the ladder), then the highest rung the office pushes into
 * `live`, then a single un-suffixed publish. Null when nothing is on air.
 */
export function pickSource(streamId, live) {
  const has = (app, name) => live.some((s) => s.app === app && s.name === name);
  if (has("ingest", streamId)) return { app: "ingest", name: streamId };
  for (const suffix of RUNG_ORDER) {
    if (has("live", streamId + suffix)) return { app: "live", name: streamId + suffix };
  }
  if (has("live", streamId)) return { app: "live", name: streamId };
  return null;
}

/**
 * desired: [{ id, sig }]   running: [{ id, sig }]
 * A changed signature (new key, new URL) is a stop followed by a start.
 */
export function diffRunning(desired, running) {
  const want = new Map(desired.map((d) => [d.id, d.sig]));
  const have = new Map(running.map((r) => [r.id, r.sig]));
  const stop = [];
  const start = [];
  for (const [id, sig] of have) if (!want.has(id) || want.get(id) !== sig) stop.push(id);
  for (const [id, sig] of want) if (!have.has(id) || have.get(id) !== sig) start.push(id);
  return { stop, start };
}

/** Restart delay after the n-th consecutive failure (0 based): base, 2x, 4x ... capped. */
export function backoffMs(attempt, baseMs = 2000, capMs = 60000) {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
}

/** A run that stayed up this long counts as healthy and resets the failure count. */
export const HEALTHY_AFTER_MS = 60000;

/**
 * Copy, no transcode: the forwarded stream costs bandwidth, not CPU.
 *
 * -rw_timeout (microseconds): when the broadcast stops, nginx can keep the dead
 * session open and the relay would sit on it for ever, still reported as
 * running. Fifteen seconds of silence makes ffmpeg exit, and the supervisor
 * restarts it and picks the source again.
 */
export function relayArgs(sourceUrl, pushUrl) {
  return ["-hide_banner", "-loglevel", "warning", "-rw_timeout", "15000000", "-i", sourceUrl, "-c", "copy", "-f", "flv", pushUrl];
}

/**
 * One decode, N encodes. Output i is `<outBase><suffix>?key=<publishKey>`.
 * Letterboxes rather than stretching a source that is not 16:9. Keyframes every
 * 2 s at 30 fps so every rung cuts at the same moment and players switch clean.
 */
export function ladderArgs({ inputUrl, outBase, publishKey, rungs, preset = "veryfast" }) {
  const n = rungs.length;
  const split = `[0:v]fps=30,split=${n}${rungs.map((_, i) => `[s${i}]`).join("")}`;
  const scales = rungs.map(
    (r, i) =>
      `[s${i}]scale=${r.width}:${r.height}:force_original_aspect_ratio=decrease,pad=${r.width}:${r.height}:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}]`,
  );
  const args = ["-hide_banner", "-loglevel", "warning", "-rw_timeout", "15000000", "-i", inputUrl, "-filter_complex", [split, ...scales].join(";")];
  rungs.forEach((r, i) => {
    args.push(
      "-map", `[v${i}]`, "-map", "0:a:0?",
      "-c:v", "libx264", "-preset", preset, "-profile:v", "high", "-pix_fmt", "yuv420p",
      "-b:v", `${r.videoKbps}k`, "-maxrate", `${r.maxrateKbps}k`, "-bufsize", `${r.bufsizeKbps}k`,
      "-g", "60", "-keyint_min", "60", "-sc_threshold", "0",
      "-c:a", "aac", "-b:a", `${r.audioKbps}k`, "-ar", "48000", "-ac", "2",
      "-f", "flv", `${outBase}${r.suffix}?key=${publishKey}`,
    );
  });
  return args;
}

/** Last lines of ffmpeg's stderr, trimmed, for the status line. */
export function tail(text, max = 300) {
  // ffmpeg echoes the URLs it was given, and ours carry a key.
  const t = String(text).replace(/key=[^\s|&"']+/g, "key=[key]").trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
  return t.length > max ? t.slice(-max) : t;
}
