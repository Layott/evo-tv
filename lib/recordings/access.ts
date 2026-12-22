import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getCurrentUser, getSession } from "@/lib/auth/guards";
import { decide, EMPTY_BOOK } from "@/lib/access/rules";
import { itemsOnSale, loadPaidBook, targetFor } from "@/lib/access/service";
import { mayStillPlay } from "@/lib/access/gate";
import { mintMediaToken, readMediaToken } from "@/lib/access/token";
import { getEntitlements } from "@/lib/api/entitlements";
import { isReleased } from "@/lib/api/release";
import { mintReplayTicket, readReplayTicket } from "@/lib/video/playback-ticket";

/**
 * Who may play a recording. The master, every rung playlist and live rewind ask here.
 */

/** What the recording is now: its replay's own flags once it has one, the channel's while it is still running. */
export async function recordingGate(rec: {
  vodId: string | null;
  streamId: string;
}): Promise<{ premium: boolean; released: boolean }> {
  if (rec.vodId) {
    const vod = (
      await db
        .select({ isPremium: schema.vods.isPremium, publishAt: schema.vods.publishAt })
        .from(schema.vods)
        .where(eq(schema.vods.id, rec.vodId))
        .limit(1)
    )[0];
    return { premium: vod?.isPremium ?? true, released: isReleased(vod?.publishAt) };
  }
  const stream = (
    await db
      .select({ isPremium: schema.streams.isPremium })
      .from(schema.streams)
      .where(eq(schema.streams.id, rec.streamId))
      .limit(1)
  )[0];
  return { premium: stream?.isPremium ?? true, released: true };
}

export type ReplayAccess =
  /** `query` is what the master appends to its rung playlists; `segmentToken` is set for a recording stored closed. */
  | { ok: true; hd: boolean; query: string; segmentToken?: string }
  | {
      ok: false;
      status: 401 | 403 | 404;
      code: "AUTH_REQUIRED" | "PREMIUM_REQUIRED" | "PURCHASE_REQUIRED" | "NOT_FOUND";
    };

/**
 * A recording sold on its own (its replay, or its channel while on air), or still stored closed from when it was.
 * The proof here is a token bound to a session, never the plain ticket.
 */
async function soldAccess(
  rec: { id: string; vodId: string | null; streamId: string; privateSegments: boolean },
  rawToken: string | null,
): Promise<ReplayAccess | null> {
  const target = rec.vodId
    ? await targetFor({ type: "vod", id: rec.vodId })
    : ({ type: "stream", id: rec.streamId } as const);
  if (!target) return { ok: false, status: 404, code: "NOT_FOUND" };
  const onSale = await itemsOnSale();
  if (!rec.privateSegments && !decide({ ...EMPTY_BOOK, onSale }, target).paid) return null;

  const claims = await readMediaToken(rawToken);
  if (claims && claims.kind === "replay" && claims.id === rec.id && (await mayStillPlay(claims))) {
    return { ok: true, hd: claims.hd, query: `t=${rawToken}`, segmentToken: rawToken! };
  }
  const session = await getSession();
  if (!session?.user) return { ok: false, status: 401, code: "AUTH_REQUIRED" };
  const { user } = session;
  const sale = decide(await loadPaidBook(user), target);
  if (sale.paid && !sale.allowed) return { ok: false, status: 403, code: "PURCHASE_REQUIRED" };
  const entitlements = await getEntitlements(user.id, user.role);
  // Not on sale but still stored closed: the ordinary premium rule.
  if (!sale.paid && (await recordingGate(rec)).premium && !entitlements.premiumContent) {
    return { ok: false, status: 403, code: "PREMIUM_REQUIRED" };
  }
  const token = mintMediaToken({
    kind: "replay",
    id: rec.id,
    userId: user.id,
    sessionId: session.session.id,
    hd: entitlements.hdPlayback,
  });
  return { ok: true, hd: entitlements.hdPlayback, query: `t=${token}`, segmentToken: token };
}

/**
 * Proof is the ticket in the URL (the app's native player can send nothing else) or a signed-in session. `ticket` in
 * the answer is what the master appends to its rung playlists.
 */
export async function replayAccess(
  rec: { id: string; vodId: string | null; streamId: string; privateSegments: boolean },
  rawTicket: string | null,
  rawToken: string | null = null,
): Promise<ReplayAccess> {
  const gate = await recordingGate(rec);
  if (!gate.released) return { ok: false, status: 404, code: "NOT_FOUND" };

  const sold = await soldAccess(rec, rawToken);
  if (sold) return sold;

  const ticket = readReplayTicket(rawTicket, rec.id);
  const ticketOpens = ticket !== null && (!gate.premium || ticket.premium);
  if (ticketOpens && ticket.hd) return { ok: true, hd: true, query: `k=${rawTicket}` };

  const user = await getCurrentUser();
  if (user) {
    const entitlements = await getEntitlements(user.id, user.role);
    if (!gate.premium || entitlements.premiumContent) {
      const claims = { hd: entitlements.hdPlayback, premium: entitlements.premiumContent };
      return { ok: true, hd: claims.hd, query: `k=${mintReplayTicket(rec.id, claims)}` };
    }
  }
  if (ticketOpens) return { ok: true, hd: ticket.hd, query: `k=${rawTicket}` };
  return user || ticket
    ? { ok: false, status: 403, code: "PREMIUM_REQUIRED" }
    : { ok: false, status: 401, code: "AUTH_REQUIRED" };
}
