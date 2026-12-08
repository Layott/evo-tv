import { NextResponse, type NextRequest } from "next/server";
import { and, asc, eq, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { isScope, SCOPES, type PlayoutScope } from "@/lib/playout/key-format";
import { auditShape, createKey, listKeys } from "@/lib/playout/keys";

/**
 * GET  /api/admin/playout-keys   every key (never the key itself) and the channels a key can be for
 * POST /api/admin/playout-keys   make a key. The full key is in this one response and never again.
 *
 * Room: broadcast. Keys are what let an outside program publish a channel's
 * schedule, so who can make them is decided by `hasCapability`, not by rank.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const [keys, channels] = await Promise.all([
    listKeys(),
    db
      .select({ id: schema.streams.id, name: schema.streams.title, isMain: schema.streams.isMainChannel })
      .from(schema.streams)
      .where(isNull(schema.streams.deletedAt))
      .orderBy(asc(schema.streams.title)),
  ]);
  return NextResponse.json({ keys, channels, scopes: SCOPES });
}

export async function POST(req: NextRequest) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (label.length < 1 || label.length > 80) {
    return NextResponse.json({ error: "Give the key a name of 1 to 80 characters, for example the machine it will live on." }, { status: 400 });
  }
  const streamId = typeof body.streamId === "string" ? body.streamId : "";
  const stream = streamId
    ? (
        await db
          .select({ id: schema.streams.id, name: schema.streams.title })
          .from(schema.streams)
          .where(and(eq(schema.streams.id, streamId), isNull(schema.streams.deletedAt)))
          .limit(1)
      )[0]
    : undefined;
  if (!stream) return NextResponse.json({ error: "Pick the channel this key is for." }, { status: 400 });

  const rawScopes = Array.isArray(body.scopes) ? body.scopes : [];
  const scopes = Array.from(new Set(rawScopes.filter(isScope))) as PlayoutScope[];
  if (scopes.length === 0 || scopes.length !== new Set(rawScopes).size) {
    return NextResponse.json({ error: `Pick what the key may do: ${SCOPES.join(" and/or ")}.` }, { status: 400 });
  }

  const { row, key } = await createKey({ label, streamId: stream.id, scopes, createdBy: guard.user.id });

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "playout.key.create",
    targetType: "playout_key",
    targetId: row.id,
    before: null,
    after: auditShape(row),
    meta: { channel: stream.name },
  });

  const [view] = (await listKeys()).filter((k) => k.id === row.id);
  return NextResponse.json({ key, record: view }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
