// Stream recorder (owner, 22 December 2026: "get vods like youtube ... replay the stream").
//
// Copies the HLS segments nginx-rtmp already writes, as they appear, to storage, and tells the app about them.
// Nothing is re-encoded: the cost is reading files and uploading them, plus one ffmpeg frame grab per broadcast for
// the thumbnail. The app decides what to record (never the 24/7 channel), where it goes, and when it is over; this
// process only moves bytes. nginx keeps 300 s of segments, so a restart of up to about four minutes loses nothing,
// and a longer gap is recorded as a discontinuity rather than hidden.
//
//   API_URL           http://api-1:3060
//   RESTREAM_SECRET   same value as the app's RESTREAM_SECRET
//   HLS_DIR           /var/hls (the hls_data volume, mounted read-only)
//   SINK              s3 (Spaces, production) or fs (a folder, development)
//   FS_DIR            for SINK=fs: the app's UPLOADS_DIR, so /api/uploads serves the files
//   SPACES_REGION, SPACES_BUCKET, SPACES_KEY, SPACES_SECRET   for SINK=s3
//   SPACES_ENDPOINT, SPACES_FORCE_PATH_STYLE (optional)       same meaning as in lib/storage/spaces.ts
//   POLL_MS           2000
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "./common.mjs";
import { parseMediaPlaylist, pickNewSegments, segmentKey, thumbnailRung } from "./recorder-logic.mjs";

const apiUrl = env("API_URL");
const secret = env("RESTREAM_SECRET");
const hlsDir = env("HLS_DIR", "/var/hls");
const sinkKind = env("SINK", "s3");
const pollMs = Number(env("POLL_MS", "2000"));
const UPLOAD_PARALLEL = 4;
const BATCH_MAX = 200;
const THUMB_AFTER_MS = 20_000;

// ---------------------------------------------------------------- storage
async function makeSink() {
  if (sinkKind === "fs") {
    const root = path.resolve(env("FS_DIR"));
    return {
      async put(key, file, contentType) {
        const dest = path.join(root, key);
        if (!dest.startsWith(root + path.sep)) throw new Error(`refusing key outside storage: ${key}`);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.copyFile(file, dest);
        void contentType;
      },
    };
  }
  const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const region = env("SPACES_REGION", "fra1");
  const bucket = env("SPACES_BUCKET");
  const client = new S3Client({
    region,
    endpoint: process.env.SPACES_ENDPOINT || `https://${region}.digitaloceanspaces.com`,
    // Same switch as lib/storage/spaces.ts: path style for an S3 emulator such as a local MinIO.
    forcePathStyle: process.env.SPACES_FORCE_PATH_STYLE === "true",
    credentials: { accessKeyId: env("SPACES_KEY"), secretAccessKey: env("SPACES_SECRET") },
  });
  return {
    async put(key, file, contentType, isPrivate = false) {
      const body = await fs.readFile(file);
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          // Media in this bucket is world-readable (lib/storage/spaces.ts), except a paid broadcast's segments,
          // which the app hands out as short signed links. A segment never changes once written.
          ACL: isPrivate ? "private" : "public-read",
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
    },
  };
}

// ---------------------------------------------------------------- api
const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
async function apiGet(p) {
  const res = await fetch(apiUrl + p, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GET ${p} -> ${res.status}`);
  return res.json();
}
async function apiPost(p, body) {
  const res = await fetch(apiUrl + p, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`POST ${p} -> ${res.status} ${json.code ?? ""}`.trim());
  return json;
}

// ---------------------------------------------------------------- work
async function readRung(streamId, rung) {
  let text;
  try {
    text = await fs.readFile(path.join(hlsDir, `${streamId}${rung}.m3u8`), "utf8");
  } catch {
    return []; // this rung is not publishing
  }
  const out = [];
  for (const s of parseMediaPlaylist(text)) {
    try {
      const st = await fs.stat(path.join(hlsDir, s.name));
      out.push({ ...s, bytes: st.size, startMs: st.mtimeMs - s.durationMs, file: path.join(hlsDir, s.name) });
    } catch {
      // Listed but already cleaned up: nginx removed it before we got here. The next segment will carry the gap.
    }
  }
  return out;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  let failed = false;
  async function worker() {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        results[i] = e instanceof Error ? e : new Error(String(e));
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const thumbTried = new Map(); // recordingId -> last attempt ms

async function grabThumbnail(rec, seg, sink) {
  const last = thumbTried.get(rec.id) ?? 0;
  if (Date.now() - last < 60_000) return;
  thumbTried.set(rec.id, Date.now());
  const out = path.join(os.tmpdir(), `thumb-${rec.id}.jpg`);
  await new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-y", "-loglevel", "error", "-i", seg.file, "-frames:v", "1", "-vf", "scale=1280:-2", "-q:v", "3", out], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-500)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${err}`))));
  });
  const key = `${rec.storagePrefix}/thumb.jpg`;
  await sink.put(key, out, "image/jpeg");
  await fs.rm(out, { force: true });
  await apiPost("/api/internal/recordings/thumbnail", { recordingId: rec.id, storageKey: key });
  console.log(`thumbnail ${rec.id}`);
}

/** Copy and report every new segment of one recording. Returns how many were recorded. */
async function collect(rec, rungs, sink) {
  let total = 0;
  const sessionStartMs = Date.parse(rec.sessionStartedAt);
  const endedAtMs = rec.endedAt ? Date.parse(rec.endedAt) : null;
  const recordedNow = {};
  for (const rung of rungs) {
    const resume = rec.rungs[rung] ?? { nextSeq: 0, lastSourceNumber: null, lastStartedAt: null };
    const fresh = pickNewSegments(await readRung(rec.streamId, rung), {
      lastNumber: resume.lastSourceNumber,
      lastStartMs: resume.lastStartedAt ? Date.parse(resume.lastStartedAt) : null,
      sessionStartMs,
      endedAtMs,
    }).slice(0, BATCH_MAX);
    if (fresh.length === 0) continue;

    const planned = fresh.map((s, i) => ({ ...s, seq: resume.nextSeq + i, key: segmentKey(rec.storagePrefix, rung, resume.nextSeq + i) }));
    const results = await mapLimit(planned, UPLOAD_PARALLEL, (s) => sink.put(s.key, s.file, "video/mp2t", rec.private));
    // Report only the unbroken run that made it, so the sequence never has a hole the next pass cannot fill.
    const firstFail = results.findIndex((r) => r instanceof Error);
    const ok = firstFail === -1 ? planned : planned.slice(0, firstFail);
    if (firstFail !== -1) console.log(`upload failed ${rec.id}${rung}: ${results[firstFail].message}`);
    if (ok.length === 0) continue;

    await apiPost("/api/internal/recordings/segments", {
      recordingId: rec.id,
      segments: ok.map((s) => ({
        rung,
        seq: s.seq,
        sourceName: s.name,
        sourceNumber: s.number,
        durationMs: s.durationMs,
        bytes: s.bytes,
        discontinuity: s.discontinuity,
        programDateTime: new Date(s.startMs).toISOString(),
        storageKey: s.key,
      })),
    });
    total += ok.length;
    recordedNow[rung] = { last: ok[ok.length - 1], seconds: (resume.nextSeq + ok.length) * 2000 };
  }

  if (!rec.hasThumbnail) {
    const rung = thumbnailRung(Object.keys(recordedNow));
    const pick = rung && recordedNow[rung];
    if (pick && pick.seconds >= THUMB_AFTER_MS) {
      await grabThumbnail(rec, pick.last, sink).catch((e) => console.log(`thumbnail failed ${rec.id}: ${e.message}`));
    }
  }
  return total;
}

let busy = false;
async function tick(sink) {
  if (busy) return;
  busy = true;
  try {
    let plan;
    try {
      plan = await apiGet("/api/internal/recordings/plan");
    } catch (e) {
      console.log(`plan failed, trying again: ${e.message}`);
      return;
    }
    for (const rec of plan.recordings) {
      try {
        const n = await collect(rec, plan.rungs, sink);
        if (n > 0) console.log(`recorded ${n} segment(s) for ${rec.id}`);
        // The broadcast is over. Finish only on a pass that found nothing new: then every segment that belongs to
        // it has been stored and reported. A pass that still found some waits for the next one.
        if (rec.status === "finalizing" && n === 0) {
          const res = await apiPost("/api/internal/recordings/finalize", { recordingId: rec.id });
          console.log(`finalized ${rec.id}: ${res.status}${res.vodId ? ` ${res.vodId}` : ""}`);
          thumbTried.delete(rec.id);
        }
      } catch (e) {
        console.log(`recording ${rec.id} failed this pass: ${e.message}`);
      }
    }
  } finally {
    busy = false;
  }
}

const sink = await makeSink();
console.log(`recorder up: sink ${sinkKind}, hls ${hlsDir}, polling ${pollMs} ms`);
const timer = setInterval(() => void tick(sink), pollMs);
void tick(sink);
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    clearInterval(timer);
    // Whatever was mid-upload is picked up by the next start: nothing is reported before it is stored.
    setTimeout(() => process.exit(0), busy ? 3000 : 0);
  });
}
