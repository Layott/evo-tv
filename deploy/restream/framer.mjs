// Takes a picture of our own live feed every ten seconds for the restream watch.
//
// Reads the segments nginx already writes, so nothing is pulled over the network and no viewer numbers move. The app
// says which channels to look at, and only while a watch window is open.
//
// Env: API_URL, RESTREAM_SECRET, HLS_DIR (default /var/hls), EVERY_MS (default 10000).

import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { apiClient, env } from "./common.mjs";
import { parseMediaPlaylist } from "./recorder-logic.mjs";

const api = apiClient(env("API_URL"), env("RESTREAM_SECRET"));
const hlsDir = env("HLS_DIR", "/var/hls");
const everyMs = Number(env("EVERY_MS", "10000"));
const PATH = "/api/internal/restream-watch/frames";

/** The newest segment of the best size this channel is publishing, or null. */
async function newestSegment(streamId) {
  for (const rung of ["_mid", "_hi", "_low", "_fhd", ""]) {
    let text;
    try {
      text = await fs.readFile(path.join(hlsDir, `${streamId}${rung}.m3u8`), "utf8");
    } catch {
      continue;
    }
    const last = parseMediaPlaylist(text).at(-1);
    if (last) return path.join(hlsDir, last.name);
  }
  return null;
}

function grab(file) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      "ffmpeg",
      ["-loglevel", "error", "-i", file, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const out = [];
    let err = "";
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => (err = (err + d).slice(-300)));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 && out.length ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg ${code}: ${err}`))));
  });
}

async function tick() {
  const { streams } = await api.get(PATH);
  for (const streamId of streams) {
    if (!/^[A-Za-z0-9_-]+$/.test(streamId)) continue;
    const segment = await newestSegment(streamId);
    if (!segment) continue;
    try {
      await api.post(PATH, { streamId, jpeg: (await grab(segment)).toString("base64") });
    } catch (e) {
      console.error(`frame ${streamId}: ${e.message}`);
    }
  }
}

let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  try {
    await tick();
  } catch (e) {
    console.error(`framer: ${e.message}`);
  } finally {
    busy = false;
  }
}
void run();
const timer = setInterval(run, everyMs);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => clearInterval(timer));
