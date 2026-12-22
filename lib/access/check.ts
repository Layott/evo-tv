import "server-only";

import { and, eq, gt, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getEntitlements } from "@/lib/api/entitlements";
import { SCREEN_LIMIT, screenLimitMessage } from "@/lib/playback/model";
import { seatAllows, type SeatOwner } from "@/lib/playback/seats";
import {
  stripClipPlaybackAll,
  stripEpisodePlayback,
  stripPlayback,
  stripVodPlayback,
  viewerFor,
  type PlaybackViewer,
} from "@/lib/api/playback";
import { decodeMediaToken, mintMediaToken, readMediaToken, type MediaClaims } from "./token";

/**
 * May this viewer play this video. Every address is judged here, at the moment it is used, by the same strip
 * functions that decide what the catalogue hands out, so the list and the bytes cannot disagree.
 */

export type Resource = Pick<MediaClaims, "kind" | "id">;

export type AccessAnswer =
  | { ok: true; hd: boolean }
  | {
      ok: false;
      status: 401 | 403 | 404 | 409;
      code: "AUTH_REQUIRED" | "PREMIUM_REQUIRED" | "PURCHASE_REQUIRED" | "NOT_FOUND" | typeof SCREEN_LIMIT;
      /** Set when the refusal has its own plain sentence. */
      message?: string;
    };

type Marks = { requiresAuth?: true; requiresPremium?: true; requiresPurchase?: true; comingSoon?: true };

function answer(marks: Marks, viewer: PlaybackViewer): AccessAnswer {
  if (marks.comingSoon) return { ok: false, status: 404, code: "NOT_FOUND" };
  if (!viewer.signedIn || marks.requiresAuth) return { ok: false, status: 401, code: "AUTH_REQUIRED" };
  if (marks.requiresPurchase) return { ok: false, status: 403, code: "PURCHASE_REQUIRED" };
  if (marks.requiresPremium) return { ok: false, status: 403, code: "PREMIUM_REQUIRED" };
  return { ok: true, hd: viewer.hd };
}

const gone: AccessAnswer = { ok: false, status: 404, code: "NOT_FOUND" };

export async function accessFor(resource: Resource, viewer: PlaybackViewer): Promise<AccessAnswer> {
  const { kind, id } = resource;
  if (kind === "stream") {
    const s = schema.streams;
    const [row] = await db
      .select({ isPremium: s.isPremium })
      .from(s)
      .where(and(eq(s.id, id), isNull(s.deletedAt)))
      .limit(1);
    return row ? answer(stripPlayback({ id, hlsUrl: "", isPremium: row.isPremium }, viewer), viewer) : gone;
  }
  if (kind === "vod") {
    const v = schema.vods;
    const [row] = await db.select().from(v).where(and(eq(v.id, id), isNull(v.deletedAt))).limit(1);
    if (!row) return gone;
    const vod = { ...row, isReplay: row.recordingId !== null, hlsUrl: "", mp4Url: "" };
    return answer(stripVodPlayback(vod, viewer), viewer);
  }
  if (kind === "episode") {
    const e = schema.episodes;
    const [row] = await db
      .select({ episode: e, showIsPremium: schema.shows.isPremium })
      .from(e)
      .innerJoin(schema.shows, eq(schema.shows.id, e.showId))
      .where(and(eq(e.id, id), isNull(e.deletedAt)))
      .limit(1);
    if (!row) return gone;
    const episode = { ...row.episode, hlsUrl: "" } as Parameters<typeof stripEpisodePlayback>[0];
    return answer(stripEpisodePlayback(episode, { isPremium: row.showIsPremium }, viewer), viewer);
  }
  if (kind === "clip") {
    const [clip] = await stripClipPlaybackAll([{ id, mp4Url: "" }], viewer);
    return answer(clip!, viewer);
  }
  const r = schema.streamRecordings;
  const [rec] = await db
    .select({ vodId: r.vodId, streamId: r.streamId })
    .from(r)
    .where(eq(r.id, id))
    .limit(1);
  if (!rec) return gone;
  // Rewinding a broadcast that is still on air is watching it.
  return accessFor(rec.vodId ? { kind: "vod", id: rec.vodId } : { kind: "stream", id: rec.streamId }, viewer);
}

async function sessionOf(claims: Pick<MediaClaims, "userId" | "sessionId">) {
  const [row] = await db
    .select({
      role: schema.user.role,
      userAgent: schema.session.userAgent,
      ipAddress: schema.session.ipAddress,
    })
    .from(schema.session)
    .innerJoin(schema.user, eq(schema.user.id, schema.session.userId))
    .where(
      and(
        eq(schema.session.id, claims.sessionId),
        eq(schema.session.userId, claims.userId),
        gt(schema.session.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * The plan's screens limit (lib/playback/seats). Asked wherever a video address is checked, issued or renewed, so a
 * player that skips the screen beat still cannot pass the limit. Null when this sign-in may play.
 */
export async function screenRefusal(owner: SeatOwner): Promise<Extract<AccessAnswer, { ok: false }> | null> {
  if (await seatAllows(owner)) return null;
  const { devices } = await getEntitlements(owner.userId, owner.role);
  return { ok: false, status: 409, code: SCREEN_LIMIT, message: screenLimitMessage(devices) };
}

/** `keep` is false for a screens refusal: stopping another device must open this one at once. */
async function check(claims: MediaClaims): Promise<{ answer: { hd: boolean } | null; keep: boolean }> {
  const session = await sessionOf(claims);
  if (!session) return { answer: null, keep: true };
  const viewer = await viewerFor({ id: claims.userId, role: session.role }, claims.sessionId);
  const access = await accessFor(claims, viewer);
  if (!access.ok) return { answer: null, keep: true };
  const owner = { userId: claims.userId, role: session.role, sessionId: claims.sessionId };
  if (await screenRefusal(owner)) return { answer: null, keep: false };
  // HD needs both: the plan the token was made under and the plan now.
  return { answer: { hd: claims.hd && access.hd }, keep: true };
}

const CHECK_TTL_MS = 30_000;
const checked = new Map<string, { at: number; answer: { hd: boolean } | null }>();

export function forgetGateChecks(): void {
  checked.clear();
}

/** Asked on every file request, so the answer is kept for half a minute, per session and video. */
export async function mayStillPlay(claims: MediaClaims, now: number = Date.now()): Promise<{ hd: boolean } | null> {
  if (claims.sessionId === "internal") return { hd: claims.hd };
  const key = `${claims.userId}|${claims.sessionId}|${claims.kind}|${claims.id}|${claims.hd}`;
  const hit = checked.get(key);
  if (hit && now - hit.at < CHECK_TTL_MS) return hit.answer;
  const { answer: result, keep } = await check(claims);
  if (checked.size > 10_000) checked.clear();
  if (keep) checked.set(key, { at: now, answer: result });
  return result;
}

/**
 * Whose address this is: the account, the session and the device that session signed in from. For the screens limit
 * and the account code. Null for a forged or dead token.
 */
export async function describeMediaToken(raw: string) {
  const claims = await readMediaToken(raw);
  if (!claims || claims.sessionId === "internal") return null;
  const session = await sessionOf(claims);
  if (!session) return null;
  const { userId, sessionId, kind, id } = claims;
  return { userId, sessionId, kind, id, device: { userAgent: session.userAgent, ipAddress: session.ipAddress } };
}

/** A new token for the same video, for the same session only: a player that was paused too long asks for one. */
export async function renewMediaToken(
  raw: string,
  caller: { userId: string; sessionId: string; role?: string | null },
): Promise<{ token: string } | Extract<AccessAnswer, { ok: false }>> {
  const old = decodeMediaToken(raw);
  if (!old || old.userId !== caller.userId || old.sessionId !== caller.sessionId) {
    return { ok: false, status: 404, code: "NOT_FOUND" };
  }
  const viewer = await viewerFor({ id: caller.userId, role: caller.role }, caller.sessionId);
  const access = await accessFor(old, viewer);
  if (!access.ok) return access;
  const full = await screenRefusal(caller);
  if (full) return full;
  const { kind, id, userId, sessionId } = old;
  return { token: mintMediaToken({ kind, id, userId, sessionId, hd: access.hd }) };
}
