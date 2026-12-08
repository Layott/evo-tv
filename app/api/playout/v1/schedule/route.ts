import type { NextRequest } from "next/server";

import { writeAudit } from "@/lib/api/audit";
import { authenticate, channelMatches } from "@/lib/playout/auth";
import { fail, ok } from "@/lib/playout/envelope";
import { replaceWindow } from "@/lib/playout/schedule-store";
import { checkSchedule, MAX_BODY_BYTES, scheduleSchema } from "@/lib/playout/validate";

/**
 * POST /api/playout/v1/schedule
 *
 * Replaces everything the key's channel holds in [from, to) with `items`.
 * Contract: docs/PLAYOUT-API.md. The key alone decides the channel.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, "schedule");
    if (!auth.ok) return auth.response;
    const { key } = auth;

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large.");
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large.");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return fail("INVALID_BODY", "The body is not valid JSON.");
    }

    // A wrong channel is a 403, not a validation error, so read it before the rest.
    const claimed = scheduleSchema.shape.channel.safeParse((raw as { channel?: unknown } | null)?.channel);
    if (claimed.success && !channelMatches(claimed.data, key)) {
      return fail("FORBIDDEN_CHANNEL", "This key may not publish to that channel.");
    }

    const checked = checkSchedule(raw);
    if (!checked.ok) return fail("INVALID_BODY", checked.message);

    const generator = (raw as { generator?: string }).generator;
    const { stored, replaced } = await replaceWindow({
      streamId: key.stream.id,
      from: checked.from,
      to: checked.to,
      items: checked.items,
      keyId: key.keyId,
      generator,
      generatedAt: checked.generatedAt,
    });

    void writeAudit({
      actorId: null,
      capability: "broadcast",
      action: "playout.schedule.publish",
      targetType: "stream",
      targetId: key.stream.id,
      before: { itemsInWindow: replaced },
      after: { itemsInWindow: stored },
      meta: {
        keyId: key.keyId,
        keyLabel: key.label,
        from: checked.from.toISOString(),
        to: checked.to.toISOString(),
        generator: generator ?? null,
      },
    });

    return ok(
      { stored, from: checked.from.toISOString(), to: checked.to.toISOString() },
      `Stored ${stored} item${stored === 1 ? "" : "s"}.`,
    );
  } catch (err) {
    console.error("[playout.schedule]", err instanceof Error ? err.message : err);
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}
