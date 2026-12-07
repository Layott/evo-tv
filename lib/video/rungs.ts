/**
 * The quality ladder, as data.
 *
 * Pure on purpose. `ingest.ts` is `server-only`, and the admin screen needs the
 * same list to tell an operator what to publish: when it kept its own copy it
 * went on advertising 2200 / 900 / 400 kbps after the ladder was re-measured,
 * and it had no 1080p line at all. One list, beside the suffixes nginx matches
 * variants on.
 */
/**
 * The rungs of the quality ladder, as suffixes on the RTMP publish name.
 *
 * These must stay in step with the `hls_variant` lines in
 * `deploy/nginx-rtmp.conf` and `infra/nginx-rtmp/nginx.conf`. nginx decides
 * what a variant is from that config; this list only teaches the app to
 * recognise the same names coming back through the publish callbacks.
 */
export const HLS_VARIANT_SUFFIXES = ["_low", "_mid", "_hi", "_fhd"] as const;

/**
 * The nginx-rtmp application the office publishes ONE input to when the server
 * makes the ladder (`rtmp://<host>/ingest/<streamId>?key=<secret>`).
 *
 * It is its own application, with HLS off, on purpose: published as a suffix
 * inside `live` (`<id>_src`) nginx would also write a public playlist for the
 * untouched source, which is a full quality, ungated copy of the broadcast
 * beside the Premium-gated rungs. In `ingest` nothing is ever served over HTTP.
 * The transcoder reads it from here and publishes the rungs into `live`.
 */
export const INGEST_APP = "ingest";
export const LIVE_APP = "live";

/**
 * What an operator has to set up in OBS, vMix or ffplayout, per rung.
 *
 * The admin screen showed one server and one key, and the ladder needs one
 * publish per rung, so an operator had to know to append `_low`, `_mid` and
 * `_hi` themselves. Nothing on the screen said so, and 1080p had no line at
 * all.
 *
 * The bitrates are what nginx advertises in `hls_variant BANDWIDTH`, and that
 * number comes from the config rather than from the stream: an encoder that
 * overshoots makes the playlist lie to players, which is worse than no ladder.
 * These are the targets to set, not suggestions.
 */
export interface RungSpec {
  suffix: (typeof HLS_VARIANT_SUFFIXES)[number];
  label: string;
  resolution: string;
  videoKbps: number;
  audioKbps: number;
  /** Premium-only rungs cost roughly seven times a 360p viewer against the allowance. */
  premiumOnly: boolean;
}

export const RUNGS: RungSpec[] = [
  { suffix: "_low", label: "360p", resolution: "640x360", videoKbps: 800, audioKbps: 96, premiumOnly: false },
  { suffix: "_mid", label: "480p", resolution: "854x480", videoKbps: 1400, audioKbps: 128, premiumOnly: false },
  { suffix: "_hi", label: "720p", resolution: "1280x720", videoKbps: 2800, audioKbps: 128, premiumOnly: true },
  { suffix: "_fhd", label: "1080p", resolution: "1920x1080", videoKbps: 5000, audioKbps: 160, premiumOnly: true },
];


/**
 * Server-side ladder: which rungs the server makes from one input.
 *
 * Stored per stream (`streams.server_ladder_rungs`). An empty or unknown list is
 * never saved: switching the ladder on with nothing selected would publish
 * nothing and leave the master playlist empty, so the selection falls back to
 * the whole ladder instead of to silence.
 */
export type RungSuffix = (typeof HLS_VARIANT_SUFFIXES)[number];

export function normaliseRungSelection(input: unknown): RungSuffix[] {
  const wanted = new Set(Array.isArray(input) ? input.filter((v): v is string => typeof v === "string") : []);
  const picked = RUNGS.filter((r) => wanted.has(r.suffix)).map((r) => r.suffix);
  return picked.length > 0 ? picked : RUNGS.map((r) => r.suffix);
}

/** True when every entry of `input` is a known rung and at least one is present. */
export function isValidRungSelection(input: unknown): input is RungSuffix[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.every((v) => typeof v === "string" && (HLS_VARIANT_SUFFIXES as readonly string[]).includes(v))
  );
}

/**
 * What the transcoder is told per rung. Derived from RUNGS so the encoder and
 * the advertised ladder cannot drift: the bitrates here are the ones
 * `hls_variant BANDWIDTH` in nginx was measured against.
 *
 * maxrate is 1.1x the target and bufsize 1x (one second of video), which keeps
 * x264 close to CBR
 * (the office encoder overshot its targets by up to 2x in the first
 * measurement, see deploy/nginx-rtmp.conf). Keyframes every 2 s at 30 fps.
 */
export interface RungEncode {
  suffix: RungSuffix;
  width: number;
  height: number;
  videoKbps: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  audioKbps: number;
}

export function rungEncodeFor(selection: readonly RungSuffix[]): RungEncode[] {
  return RUNGS.filter((r) => selection.includes(r.suffix)).map((r) => {
    const [w, h] = r.resolution.split("x").map(Number);
    return {
      suffix: r.suffix,
      width: w,
      height: h,
      videoKbps: r.videoKbps,
      maxrateKbps: Math.round(r.videoKbps * 1.1),
      bufsizeKbps: r.videoKbps,
      audioKbps: r.audioKbps,
    };
  });
}
