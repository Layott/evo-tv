import type { NextRequest } from "next/server";

import { writeAudit } from "@/lib/api/audit";
import { authenticate } from "@/lib/playout/auth";
import { fail, ok } from "@/lib/playout/envelope";
import { listScenes } from "@/lib/playout/library-store";
import { applyChanges, changesSince, headSeq } from "@/lib/playout/schedule-store";
import {
  checkChanges,
  checkWindow,
  decodeCursor,
  encodeCursor,
  MAX_SYNC_BODY_BYTES,
  MAX_SYNC_ITEMS,
} from "@/lib/playout/validate-sync";

/**
 * GET  /api/playout/v1/schedule/changes?since=&from=&to=   (scope: sync)
 * POST /api/playout/v1/schedule/changes                     (scope: sync)
 *
 * The two-way schedule sync. GET lists every programme starting in [from, to)
 * that changed after the cursor (tombstones included); POST applies the
 * plugin's edits and deletions, latest change wins per programme. Contract:
 * docs/PLAYOUT-API.md.
 */
export const dynamic = "force-dynamic";

function publicItem(i: { id: string; start: string; end: string; title: string; subtitle: string; kind: string; fileId: string | null; inPointMs: number; outPointMs: number; scene: string | null; updatedAt: string; deletedAt: string | null; origin: string }) {
  return {
    id: i.id,
    start: i.start,
    end: i.end,
    title: i.title,
    subtitle: i.subtitle,
    kind: i.kind,
    fileId: i.fileId,
    inPointMs: i.inPointMs,
    outPointMs: i.outPointMs,
    scene: i.scene,
    updatedAt: i.updatedAt,
    deletedAt: i.deletedAt,
    origin: i.origin,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, "sync");
    if (!auth.ok) return auth.response;
    const { key } = auth;

    const q = req.nextUrl.searchParams;
    const win = checkWindow(q.get("from"), q.get("to"));
    if (!win.ok) return fail("INVALID_BODY", win.message);
    const sinceRaw = q.get("since");
    const since = decodeCursor(sinceRaw);
    if (sinceRaw && since == null) return fail("INVALID_BODY", "since: not a cursor this server issued");

    // The channel's newest committed change is read BEFORE the list. Writers hold a per-channel lock
    // from their first number to commit (lockChannelChanges), so every committed row is numbered below
    // every in-flight one and nothing numbered under a cursor can appear after it was handed out.
    const head = await headSeq(key.stream.id);
    const rows = await changesSince({
      streamId: key.stream.id,
      from: win.from.toISOString(),
      to: win.to.toISOString(),
      since,
      limit: MAX_SYNC_ITEMS,
    });
    // The cursor moves to the last change handed over. With nothing to hand over it stays where it was,
    // or, for a first pull, goes to the channel's newest change as read before the list.
    const cursor = rows.length ? rows[rows.length - 1].seq : (since ?? head);
    return ok({ cursor: encodeCursor(cursor), items: rows.map(publicItem) });
  } catch (err) {
    console.error("[playout.changes.get]", err instanceof Error ? err.message : err);
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, "sync");
    if (!auth.ok) return auth.response;
    const { key } = auth;

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_SYNC_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large.");
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_SYNC_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large.");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return fail("INVALID_BODY", "The body is not valid JSON.");
    }
    const checked = checkChanges(raw);
    if (!checked.ok) return fail("INVALID_BODY", checked.message);

    // A live block's scene must be one the plugin reported.
    const named = checked.items.filter((i) => i.scene);
    if (named.length) {
      const scenes = new Set(await listScenes(key.stream.id));
      const bad = named.find((i) => !scenes.has(i.scene as string));
      if (bad) return fail("INVALID_BODY", `item ${bad.id}: scene "${bad.scene}" is not one of the scenes reported with the library`);
    }

    // The cursor answered is the channel's position just BEFORE this push: it can never skip a
    // change the plugin has not pulled, at the price of the plugin reading its own push back once
    // (same updatedAt, so it changes nothing). The safe cycle is still GET, merge, POST.
    const cursor = await headSeq(key.stream.id);
    const result = await applyChanges({ streamId: key.stream.id, items: checked.items, deletions: checked.deletions });

    void writeAudit({
      actorId: null,
      capability: "broadcast",
      action: "playout.schedule.sync",
      targetType: "stream",
      targetId: key.stream.id,
      before: { pushed: checked.items.length + checked.deletions.length },
      after: { applied: result.applied.length, rejected: result.rejected.length },
      meta: { keyId: key.keyId, keyLabel: key.label, items: checked.items.length, deletions: checked.deletions.length },
    });

    return ok(
      {
        cursor: encodeCursor(cursor),
        applied: result.applied,
        rejected: result.rejected.map((r) => ({ id: r.id, reason: "older", current: publicItem(r.current) })),
      },
      `Applied ${result.applied.length}, kept the server copy of ${result.rejected.length}.`,
    );
  } catch (err) {
    console.error("[playout.changes.post]", err instanceof Error ? err.message : err);
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}
