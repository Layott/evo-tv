import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { isPlatform, PLATFORM_PRESETS, validateDestinationKey, validateIngestUrl } from "@/lib/restream/platforms";
import { agentStatus, auditShape, createDestination, isFresh, listForStream, toView } from "@/lib/restream/store";
import { resolveKey } from "@/lib/crypto/secret-box";
import { SecretBoxKeyError } from "@/lib/crypto/secret-box";
import { rtmpLadderInputServer } from "@/lib/video/ingest-address";

/**
 * GET  /api/admin/streams/[id]/restream   destinations and the ladder setting
 * POST /api/admin/streams/[id]/restream   add a destination
 *
 * Stream keys are write-only: they go in encrypted and only the last four
 * characters ever come back out.
 */
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const stream = (
    await db
      .select({
        id: schema.streams.id,
        isLive: schema.streams.isLive,
        ingestKind: schema.streams.ingestKind,
        serverLadderEnabled: schema.streams.serverLadderEnabled,
        serverLadderRungs: schema.streams.serverLadderRungs,
      })
      .from(schema.streams)
      .where(eq(schema.streams.id, id))
      .limit(1)
  )[0];
  if (!stream) return new NextResponse("Stream not found", { status: 404 });
  const rows = await listForStream(id);
  const seen = await agentStatus();
  let keysStorable = true;
  try {
    resolveKey();
  } catch {
    keysStorable = false;
  }
  return NextResponse.json({
    streamId: id,
    // What this server can do right now. Each false has a plain sentence on the screen.
    capabilities: {
      keysStorable,
      agentConfigured: (process.env.RESTREAM_SECRET ?? "").length >= 16,
      relayRunning: isFresh(seen.relay),
      transcoderRunning: isFresh(seen.ladder),
    },
    ingestKind: stream.ingestKind,
    isLive: stream.isLive,
    ladder: {
      enabled: stream.serverLadderEnabled,
      rungs: stream.serverLadderRungs,
      // Where the office publishes the single input when the ladder is on.
      inputServer: rtmpLadderInputServer(),
    },
    destinations: rows.map(toView),
    presets: Object.values(PLATFORM_PRESETS),
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const stream = (
    await db.select({ id: schema.streams.id }).from(schema.streams).where(eq(schema.streams.id, id)).limit(1)
  )[0];
  if (!stream) return new NextResponse("Stream not found", { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  if (!isPlatform(body.platform)) {
    return NextResponse.json({ error: "platform must be twitch, youtube, kick, tiktok or custom" }, { status: 400 });
  }
  const platform = body.platform;
  const ingestRaw =
    typeof body.ingestUrl === "string" && body.ingestUrl.trim() ? body.ingestUrl : PLATFORM_PRESETS[platform].ingestUrl;
  const url = validateIngestUrl(ingestRaw, { allowInternal: process.env.RESTREAM_ALLOW_INTERNAL === "1" });
  if (!url.ok) return NextResponse.json({ error: url.error }, { status: 400 });
  const key = validateDestinationKey(body.streamKey);
  if (!key.ok) return NextResponse.json({ error: key.error }, { status: 400 });
  if (body.label !== undefined && typeof body.label !== "string") {
    return NextResponse.json({ error: "label must be a string" }, { status: 400 });
  }
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
  }
  const label = ((body.label as string | undefined) ?? "").trim().slice(0, 80) || PLATFORM_PRESETS[platform].label;

  let row;
  try {
    row = await createDestination({
      streamId: id,
      platform,
      label,
      ingestUrl: url.url,
      key: key.key,
      enabled: (body.enabled as boolean | undefined) ?? true,
    });
  } catch (err) {
    if (err instanceof SecretBoxKeyError) {
      return NextResponse.json({ error: "Restream keys cannot be stored: SECRET_BOX_KEY is not set on the server" }, { status: 503 });
    }
    throw err;
  }

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "stream.destination.create",
    targetType: "stream_destination",
    targetId: row.id,
    before: null,
    after: auditShape(row),
    meta: { streamId: id, label },
  });

  return NextResponse.json({ destination: toView(row) }, { status: 201 });
}
