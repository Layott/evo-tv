import { NextResponse, type NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { destinationsToRelay, ladderToRun, type PlanDestination, type PlanStream } from "@/lib/restream/plan";
import { buildPushUrl } from "@/lib/restream/platforms";
import { plainKey } from "@/lib/restream/store";
import { log } from "@/lib/log";

/**
 * GET /api/internal/restream/plan?scope=relay|ladder
 *
 * Polled every few seconds by the relay (scope=relay) and the transcoder
 * (scope=ladder). Auth: Authorization: Bearer ${RESTREAM_SECRET}.
 *
 * relay:  the enabled destinations of every live stream, each with the full
 *         push address (the decrypted key is part of it). Decryption happens
 *         only here and only for this caller; the key never goes to a browser.
 * ladder: the live streams whose server ladder is on and the rungs to make.
 *         No destinations and no keys are sent to the transcoder.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const scope = req.nextUrl.searchParams.get("scope");
  if (scope !== "relay" && scope !== "ladder") {
    return NextResponse.json({ error: "scope must be relay or ladder" }, { status: 400 });
  }

  const streams: PlanStream[] = await db
    .select({
      id: schema.streams.id,
      isLive: schema.streams.isLive,
      deletedAt: schema.streams.deletedAt,
      ingestKind: schema.streams.ingestKind,
      serverLadderEnabled: schema.streams.serverLadderEnabled,
      serverLadderRungs: schema.streams.serverLadderRungs,
    })
    .from(schema.streams)
    .where(and(eq(schema.streams.isLive, true), isNull(schema.streams.deletedAt)));

  if (scope === "ladder") {
    const publishKey = process.env.LADDER_PUBLISH_KEY ?? "";
    return NextResponse.json({ publishKey, streams: ladderToRun(streams) });
  }

  const rows = await db.select().from(schema.streamDestinations).where(eq(schema.streamDestinations.enabled, true));
  const wanted = destinationsToRelay(streams, rows as unknown as (PlanDestination & (typeof rows)[number])[]);
  const out: Array<{ id: string; streamId: string; label: string; platform: string; pushUrl: string }> = [];
  for (const d of wanted) {
    try {
      out.push({ id: d.id, streamId: d.streamId, label: d.label, platform: d.platform, pushUrl: buildPushUrl(d.ingestUrl, plainKey(d)) });
    } catch (err) {
      // A key that will not decrypt (SECRET_BOX_KEY changed) is reported on the row, not thrown.
      log.error("restream.decrypt_failed", { destinationId: d.id, error: err instanceof Error ? err.message : String(err) });
      await db
        .update(schema.streamDestinations)
        .set({ lastStatus: "error", lastError: "Stored key cannot be read. Paste the key again.", lastStatusAt: new Date().toISOString() })
        .where(eq(schema.streamDestinations.id, d.id));
    }
  }
  return NextResponse.json({ destinations: out });
}
