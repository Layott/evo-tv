import { spawn } from "node:child_process";
import { HEALTHY_AFTER_MS, backoffMs, tail } from "./logic.mjs";

export function env(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") {
    console.error(`${name} is required`);
    process.exit(1);
  }
  return v;
}

export function apiClient(baseUrl, secret) {
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  return {
    async get(path) {
      const res = await fetch(baseUrl + path, { headers, signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`GET ${path} -> ${res.status}`);
      return res.json();
    },
    async post(path, body) {
      const res = await fetch(baseUrl + path, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`POST ${path} -> ${res.status}`);
    },
  };
}

/**
 * Keeps one ffmpeg per id alive.
 *
 * reconcile(desired) is called every poll with Map(id -> { sig, build }).
 * `build()` returns the argument list, or null when the source is not on air
 * yet. A process that exits is restarted with exponential backoff, and the
 * failure count resets once a run has stayed up HEALTHY_AFTER_MS. Status goes
 * through onStatus(id, status, error) and is deduplicated here.
 */
export function createSupervisor({ bin = "ffmpeg", onStatus, baseMs = 2000, capMs = 60000, spawnFn = spawn, log = console.log }) {
  const procs = new Map();
  const lastReported = new Map();

  function report(id, status, error) {
    const k = `${status}|${error ?? ""}`;
    if (lastReported.get(id) === k) return;
    lastReported.set(id, k);
    Promise.resolve(onStatus(id, status, error)).catch((e) => log(`status report failed for ${id}: ${e.message}`));
  }

  function launch(id, p) {
    const args = p.build();
    if (!args) {
      p.attempt += 1;
      p.timer = setTimeout(() => launch(id, p), backoffMs(p.attempt - 1, baseMs, capMs));
      report(id, "retrying", "Waiting for the broadcast to be on air");
      return;
    }
    report(id, "starting");
    const child = spawnFn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    p.child = child;
    p.startedAt = Date.now();
    let err = "";
    child.stderr.on("data", (d) => {
      err = (err + d.toString()).slice(-2000);
    });
    const runningTimer = setTimeout(() => report(id, "running"), 5000);
    child.on("error", (e) => {
      err += ` ${e.message}`;
    });
    child.on("close", (code) => {
      clearTimeout(runningTimer);
      p.child = null;
      if (p.stopping) return;
      if (Date.now() - p.startedAt >= HEALTHY_AFTER_MS) p.attempt = 0;
      const wait = backoffMs(p.attempt, baseMs, capMs);
      p.attempt += 1;
      report(id, "retrying", `ffmpeg exited (${code}): ${tail(err)}`.slice(0, 300));
      p.timer = setTimeout(() => launch(id, p), wait);
    });
  }

  function stop(id, status = "stopped") {
    const p = procs.get(id);
    if (!p) return;
    p.stopping = true;
    clearTimeout(p.timer);
    if (p.child) p.child.kill("SIGTERM");
    procs.delete(id);
    report(id, status);
  }

  return {
    reconcile(desired) {
      for (const [id, p] of procs) {
        if (!desired.has(id) || desired.get(id).sig !== p.sig) stop(id);
      }
      for (const [id, d] of desired) {
        // A process already waiting or running keeps going, but its next start must
        // see this poll's view of the world, not the one it was created under.
        if (procs.has(id)) {
          procs.get(id).build = d.build;
          continue;
        }
        const p = { sig: d.sig, build: d.build, attempt: 0, child: null, timer: null, stopping: false, startedAt: 0 };
        procs.set(id, p);
        launch(id, p);
      }
    },
    ids: () => [...procs.keys()],
    stopAll() {
      for (const id of [...procs.keys()]) stop(id);
    },
  };
}
