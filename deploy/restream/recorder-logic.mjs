// Pure parts of the recorder, so tests/recorder-logic.test.ts can prove them without nginx, storage or the API.

/**
 * Read a media playlist nginx-rtmp wrote. Returns its segments in order with nginx's fragment number (the digits
 * after the last "-" in `<stream>_low-123.ts`) and whether a discontinuity tag came before it.
 */
export function parseMediaPlaylist(text) {
  const out = [];
  let duration = null;
  let discontinuity = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      const v = Number.parseFloat(line.slice(8));
      duration = Number.isFinite(v) ? v : null;
      continue;
    }
    if (line === "#EXT-X-DISCONTINUITY") {
      discontinuity = true;
      continue;
    }
    if (line.startsWith("#")) continue;
    const name = line.split("?")[0].split("/").pop();
    const m = /-(\d+)\.ts$/.exec(name);
    if (duration !== null && m) {
      out.push({ name, number: Number(m[1]), durationMs: Math.round(duration * 1000), discontinuity });
    }
    duration = null;
    discontinuity = false;
  }
  return out;
}

/**
 * Which of the playlist's segments belong to this recording and have not been recorded yet.
 *
 * Decided by time, not by nginx's numbers, because the numbers restart when nginx restarts or loses its playlist:
 * a segment is new when it started after the last one recorded. A recording's first segment must have started
 * after the broadcast did (less a little slack for the clock of the first fragment), so leftovers from an earlier
 * broadcast are never taken. A finishing recording takes nothing that started after the broadcast ended, so the
 * next broadcast on the same channel never leaks into it.
 *
 * `segments` carry `startMs` (file mtime less duration). Returns them in order, each marked `discontinuity` when
 * nginx said so or when its number does not follow the previous one (segments were lost or numbering restarted).
 */
export function pickNewSegments(segments, { lastNumber, lastStartMs, sessionStartMs, endedAtMs }, slackMs = 5000) {
  const fresh = [];
  let prevNumber = lastNumber ?? null;
  for (const s of segments) {
    if (lastStartMs != null) {
      if (s.startMs <= lastStartMs + 500) continue;
    } else if (s.startMs < sessionStartMs - slackMs) {
      continue;
    }
    if (endedAtMs != null && s.startMs >= endedAtMs) continue;
    const broken = prevNumber !== null && s.number !== prevNumber + 1;
    fresh.push({ ...s, discontinuity: Boolean(s.discontinuity || broken) });
    prevNumber = s.number;
  }
  return fresh;
}

/** Where a segment is stored. The prefix comes from the app; the recorder only adds the rung and the sequence. */
export function segmentKey(prefix, rung, seq) {
  return `${prefix}/${rung}/${seq}.ts`;
}

/** The rung the thumbnail is taken from: the best picture available. */
export function thumbnailRung(available) {
  for (const r of ["_fhd", "_hi", "_mid", "_low"]) if (available.includes(r)) return r;
  return null;
}
