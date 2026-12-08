import type { NextRequest } from "next/server";

import { authenticate } from "@/lib/playout/auth";
import { fail, ok } from "@/lib/playout/envelope";
import { loadChannelState, setNowAiring, setOffAir } from "@/lib/playout/now-airing";
import { checkNowAiring, MAX_BODY_BYTES } from "@/lib/playout/validate";

/**
 * POST /api/playout/v1/now-airing
 *
 * `live: false` takes the channel off air. Otherwise sets what is airing. The
 * effect is the shared one in lib/playout/now-airing.ts, the same code the
 * older PLAYOUT_SECRET hook runs. Contract: docs/PLAYOUT-API.md.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, "now-airing");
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
    const checked = checkNowAiring(raw);
    if (!checked.ok) return fail("INVALID_BODY", checked.message);
    const body = checked.body;

    const existing = await loadChannelState(key.stream.id);
    if (!existing) return fail("UNAUTHORIZED", "Missing, unknown or revoked playout key.");

    const meta = { keyId: key.keyId, keyLabel: key.label };
    if (!body.live) {
      await setOffAir(key.stream.id, meta);
      return ok({ ok: true });
    }
    await setNowAiring(
      key.stream.id,
      existing,
      {
        title: body.title ?? null,
        subtitle: body.subtitle ?? null,
        targetId: body.itemId ?? null,
        thumbnailUrl: null,
        startedAt: body.startedAt ? new Date(body.startedAt).toISOString() : null,
      },
      meta,
    );
    return ok({ ok: true });
  } catch (err) {
    console.error("[playout.now-airing]", err instanceof Error ? err.message : err);
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}
