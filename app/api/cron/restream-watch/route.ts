import { NextResponse, type NextRequest } from "next/server";

import { log } from "@/lib/log";
import { pruneActivity } from "@/lib/restream-watch/activity";
import { pruneFlags, runSourceAlarm } from "@/lib/restream-watch/alarm";
import { ingestEdgeLog } from "@/lib/restream-watch/edge-log";
import { pruneFrames } from "@/lib/restream-watch/frames";
import { pruneSuspects } from "@/lib/restream-watch/suspects";
import { runPictureWatcher } from "@/lib/restream-watch/watcher";

/**
 * The restream watch. `deploy/cron.sh restream-watch`, every 5 minutes: reads the edge log, runs the source alarm
 * and, while a watched window is open, the YouTube and Twitch picture watcher. Machine state, so no audit row.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // One part failing must not stop the others.
  const step = async <T>(name: string, run: () => Promise<T>) => {
    try {
      return await run();
    } catch (err) {
      log.error("restream_watch.step_failed", { step: name, error: err instanceof Error ? err.message : String(err) });
      return { failed: true };
    }
  };
  const edgeLog = await step("edge_log", ingestEdgeLog);
  const sources = await step("source_alarm", () => runSourceAlarm());
  const pictures = await step("picture_watch", () => runPictureWatcher());
  await step("prune", async () => {
    await pruneActivity();
    await pruneFlags();
    await pruneFrames();
    await pruneSuspects();
  });
  return NextResponse.json({ ok: true, edgeLog, sources, pictures });
}
