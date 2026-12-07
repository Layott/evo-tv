// Restream relay. One ffmpeg `-c copy` per enabled destination of every live
// stream: no transcode, so the cost is the upload bandwidth and nothing more.
//
//   API_URL           https://api.evotv.co   (or http://api-1:3060 on the compose network)
//   RESTREAM_SECRET   same value as the app's RESTREAM_SECRET
//   RTMP_HOST         nginx-rtmp host the relay pulls from (default nginx-rtmp)
//   STAT_URL          http://nginx-rtmp:8080/stat
//   POLL_MS           5000
import { apiClient, createSupervisor, env } from "./common.mjs";
import { parseStat, pickSource, relayArgs } from "./logic.mjs";

const api = apiClient(env("API_URL"), env("RESTREAM_SECRET"));
const rtmpHost = env("RTMP_HOST", "nginx-rtmp");
const statUrl = env("STAT_URL", "http://nginx-rtmp:8080/stat");
const pollMs = Number(env("POLL_MS", "5000"));

// ffmpeg echoes the push address, which ends in the stream key. Scrub it here
// as well as in the app, so the key never leaves this process in a request body.
const pushUrls = new Map();
function scrub(id, text) {
  const url = pushUrls.get(id);
  if (!text || !url) return text;
  const key = url.slice(url.lastIndexOf("/") + 1);
  return text.split(url).join("[url]").split(key).join("[key]");
}

const sup = createSupervisor({
  capMs: 15000,
  onStatus: (id, status, error) =>
    api.post("/api/internal/restream/status", { destinationId: id, status, error: scrub(id, error) }),
});

async function liveStreams() {
  const res = await fetch(statUrl, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`stat -> ${res.status}`);
  return parseStat(await res.text());
}

async function tick() {
  let plan;
  let live;
  try {
    [plan, live] = await Promise.all([api.get("/api/internal/restream/plan?scope=relay"), liveStreams()]);
  } catch (e) {
    // An API or nginx blip must not drop a stream that is going out fine.
    console.log(`poll failed, leaving relays as they are: ${e.message}`);
    return;
  }
  const desired = new Map();
  for (const d of plan.destinations) {
    pushUrls.set(d.id, d.pushUrl);
    desired.set(d.id, {
      // The key is part of the push address, so a replaced key restarts the relay.
      sig: d.pushUrl,
      build: () => {
        const src = pickSource(d.streamId, live);
        return src ? relayArgs(`rtmp://${rtmpHost}:1935/${src.app}/${src.name}`, d.pushUrl) : null;
      },
    });
  }
  sup.reconcile(desired);
}

console.log(`restream relay up, polling ${pollMs} ms`);
setInterval(tick, pollMs);
tick();
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { sup.stopAll(); setTimeout(() => process.exit(0), 500); });
