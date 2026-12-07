import { NextResponse, type NextRequest } from "next/server";

import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";
import {
  CHANNEL_BREAKS_FLAG_KEY,
  readChannelBreaks,
  normalizeChannelBreaks,
} from "@/lib/channel-breaks";
import { mergeV1IntoV2, type ChannelBreaksV1Body } from "@/lib/channel-breaks-shape";
import {
  channelBreaksV1Schema,
  channelBreaksV2Schema,
} from "@/lib/channel-breaks-schema";
import { writeAudit } from "@/lib/api/audit";

/**
 * GET  /api/admin/channel-breaks - support_admin+. The channel's rhythm.
 * PUT  /api/admin/channel-breaks - support_admin+. Version 2 replaces it; version 1 is merged into it.
 *
 * These are the channel-wide settings. A stream's own on-air cards are under
 * `/api/admin/channel-breaks/streams/[id]`. Viewers read the settings in force
 * through `GET /api/channel/breaks`, which also tells them whether their own
 * subscription removes the ads.
 */

export async function GET() {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;
  return NextResponse.json(await readChannelBreaks());
}

export async function PUT(req: NextRequest) {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // The current form sends version 2. The shipped app's admin screen still
  // sends version 1, which is upgraded by the same parser that reads old rows.
  const isV2 =
    typeof body === "object" && body !== null && (body as { version?: unknown }).version === 2;
  const parsed = (isV2 ? channelBreaksV2Schema : channelBreaksV1Schema).safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }

  // What it was, so the log can say what moved, and so a version 1 save can be
  // merged into it. Read before the write, because afterwards there is nothing
  // left to compare against: this row is a single settings blob.
  const stored = await readChannelBreaks();
  const before = stored as unknown as Record<string, unknown>;

  // A version 2 body is the whole truth. A version 1 body (the shipped app)
  // only carries what version 1 can say, so it is merged INTO the stored
  // settings and never resets counts, order or switches it cannot express.
  const payload = (isV2
    ? normalizeChannelBreaks(parsed.data)
    : mergeV1IntoV2(stored, parsed.data as ChannelBreaksV1Body)) as unknown as Record<
    string,
    unknown
  >;

  await db
    .insert(schema.featureFlags)
    .values({
      key: CHANNEL_BREAKS_FLAG_KEY,
      enabled: true,
      description: "Channel ad breaks, on-air cards, and filler when the feed drops",
      payload,
    })
    .onConflictDoUpdate({
      target: schema.featureFlags.key,
      set: { payload, enabled: true },
    });

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "channel.breaks.update",
    targetType: "system",
    targetId: "channel",
    before,
    after: payload,
  });

  return NextResponse.json(payload);
}
