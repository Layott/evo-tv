// Server-side ladder. For every live stream with the ladder on, one ffmpeg
// reads the single input from the `ingest` application and publishes the
// selected rungs into `live` as <streamId>_low|_mid|_hi|_fhd, which is exactly
// what nginx-rtmp turns into the master playlist today.
//
// CPU: this is the part that needs a real server. See docs/RUNBOOK-transcode-server.md.
//
//   API_URL           where the app is reachable from here
//   RESTREAM_SECRET   same value as the app's RESTREAM_SECRET
//   RTMP_HOST         nginx-rtmp host (default nginx-rtmp); 1935 must be reachable
//   PRESET            x264 preset (default veryfast)
//   POLL_MS           5000
import { apiClient, createSupervisor, env } from "./common.mjs";
import { ladderArgs } from "./logic.mjs";

const api = apiClient(env("API_URL"), env("RESTREAM_SECRET"));
const rtmpHost = env("RTMP_HOST", "nginx-rtmp");
const preset = env("PRESET", "veryfast");
const pollMs = Number(env("POLL_MS", "5000"));

// No /stat here (it is not published off the droplet): a stream that is not
// being published makes ffmpeg exit at once and the supervisor retries, with a
// short cap so a broadcast that starts is picked up within seconds.
const sup = createSupervisor({
  capMs: 8000,
  baseMs: 1000,
  onStatus: async (id, status, error) => console.log(`${id} ${status}${error ? " " + error : ""}`),
});

async function tick() {
  let plan;
  try {
    plan = await api.get("/api/internal/restream/plan?scope=ladder");
  } catch (e) {
    console.log(`poll failed, leaving encoders as they are: ${e.message}`);
    return;
  }
  const desired = new Map();
  for (const s of plan.streams) {
    desired.set(s.streamId, {
      sig: s.rungs.map((r) => r.suffix).join(","),
      build: () =>
        ladderArgs({
          inputUrl: `rtmp://${rtmpHost}:1935/ingest/${s.streamId}`,
          outBase: `rtmp://${rtmpHost}:1935/live/${s.streamId}`,
          publishKey: plan.publishKey,
          rungs: s.rungs,
          preset,
        }),
    });
  }
  sup.reconcile(desired);
}

console.log(`transcoder up, polling ${pollMs} ms, preset ${preset}`);
setInterval(tick, pollMs);
tick();
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { sup.stopAll(); setTimeout(() => process.exit(0), 500); });
