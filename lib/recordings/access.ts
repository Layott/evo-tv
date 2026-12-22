import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/guards";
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
  | { ok: true; hd: boolean; ticket: string }
  | { ok: false; status: 401 | 403 | 404; code: "AUTH_REQUIRED" | "PREMIUM_REQUIRED" | "NOT_FOUND" };

/**
 * Proof is the ticket in the URL (the app's native player can send nothing else) or a signed-in session. `ticket` in
 * the answer is what the master appends to its rung playlists.
 */
export async function replayAccess(
  rec: { id: string; vodId: string | null; streamId: string },
  rawTicket: string | null,
): Promise<ReplayAccess> {
  const gate = await recordingGate(rec);
  if (!gate.released) return { ok: false, status: 404, code: "NOT_FOUND" };

  const ticket = readReplayTicket(rawTicket, rec.id);
  const ticketOpens = ticket !== null && (!gate.premium || ticket.premium);
  if (ticketOpens && ticket.hd) return { ok: true, hd: true, ticket: rawTicket! };

  const user = await getCurrentUser();
  if (user) {
    const entitlements = await getEntitlements(user.id, user.role);
    if (!gate.premium || entitlements.premiumContent) {
      const claims = { hd: entitlements.hdPlayback, premium: entitlements.premiumContent };
      return { ok: true, hd: claims.hd, ticket: mintReplayTicket(rec.id, claims) };
    }
  }
  if (ticketOpens) return { ok: true, hd: ticket.hd, ticket: rawTicket! };
  return user || ticket
    ? { ok: false, status: 403, code: "PREMIUM_REQUIRED" }
    : { ok: false, status: 401, code: "AUTH_REQUIRED" };
}
