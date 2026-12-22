import "server-only";
import { and, desc, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { writeAudit } from "@/lib/api/audit-write";
import { toPreview, toGray } from "./decode";
import { ALERT_SCORE, REVIEW_SCORE, bestFrame, prepare } from "./phash";
import { recentFrames, type OurFrame } from "./frames";
import { alertAdmins } from "./alerts";
import { takedownKit } from "./takedown";
import { OWN_NEEDLES } from "./own";

/** Streams and posts elsewhere that may be ours. The only writer of `restream_suspects`. */

export interface Sighted {
  platform: "youtube" | "twitch" | "telegram";
  externalId: string;
  url: string;
  title: string;
  channelName: string;
  foundBy: string;
}

export type Frames = Awaited<ReturnType<typeof recentFrames>>;

/**
 * Record one sighting and score its picture against our frames. A sighting somebody already decided is only marked
 * as seen again.
 */
export async function recordSuspect(
  sighted: Sighted,
  image: Buffer | null,
  frames: Frames,
  now: number = Date.now(),
): Promise<{ score: number | null }> {
  const t = schema.restreamSuspects;
  const seen = new Date(now).toISOString();
  const where = and(eq(t.platform, sighted.platform), eq(t.externalId, sighted.externalId));
  const [before] = await db.select().from(t).where(where).limit(1);
  if (before && before.status !== "open") {
    await db.update(t).set({ lastSeenAt: seen }).where(where);
    return { score: before.score };
  }

  let match: { score: number; frame: OurFrame } | null = null;
  let theirs: string | null = null;
  if (image) {
    try {
      match = frames.length ? bestFrame(prepare(await toGray(image)), frames) : null;
      theirs = await toPreview(image);
    } catch {
      // Not a picture we can read: listed by its address alone.
    }
  }
  const better = match && (before?.score == null || match.score >= before.score);
  const score = better ? match!.score : (before?.score ?? null);
  // Pictures are only kept for what a person may be asked to look at.
  const keep = score === null || score >= REVIEW_SCORE;
  const pictures = better
    ? { theirImage: keep ? theirs : null, ourImage: keep ? match!.frame.preview : null, ourFrameAt: match!.frame.capturedAt }
    : before
      ? {}
      : { theirImage: theirs, ourImage: null, ourFrameAt: null };

  const values = { url: sighted.url, title: sighted.title.slice(0, 300), channelName: sighted.channelName.slice(0, 200), foundBy: sighted.foundBy.slice(0, 100), score, lastSeenAt: seen, ...pictures };
  await db
    .insert(t)
    .values({ id: generateId("sus"), platform: sighted.platform, externalId: sighted.externalId, firstSeenAt: seen, ...values })
    .onConflictDoUpdate({ target: [t.platform, t.externalId], set: values });
  return { score };
}

/** One alert for everything new that is very likely ours, or came from Telegram. */
export async function alertNewSuspects(now: number = Date.now()): Promise<number> {
  const t = schema.restreamSuspects;
  const due = await db
    .select({ id: t.id, url: t.url, score: t.score })
    .from(t)
    .where(and(eq(t.status, "open"), isNull(t.alertedAt), or(gte(t.score, ALERT_SCORE), and(eq(t.platform, "telegram"), inArray(t.foundBy, OWN_NEEDLES)))));
  if (due.length === 0) return 0;
  const first = due[0]!;
  const match = first.score === null ? "" : ` Picture match ${Math.round(first.score * 100)}%.`;
  const sent = await alertAdmins(
    "suspect",
    "A stream elsewhere may be ours",
    `${first.url}${match}${due.length > 1 ? ` And ${due.length - 1} more.` : ""}`,
    now,
  );
  if (!sent) return 0;
  for (const s of due) await db.update(t).set({ alertedAt: new Date(now).toISOString() }).where(eq(t.id, s.id));
  return due.length;
}

/** What a person should look at: undecided and likely, plus confirmed matches with their takedown text. */
export async function listSuspects(now: number = Date.now()) {
  const t = schema.restreamSuspects;
  const since = new Date(now - 14 * 24 * 3600_000).toISOString();
  const rows = await db
    .select()
    .from(t)
    .where(and(gte(t.lastSeenAt, since), ne(t.status, "not_ours"), or(isNull(t.score), gte(t.score, REVIEW_SCORE), eq(t.status, "match"))))
    .orderBy(desc(t.lastSeenAt))
    .limit(100);
  return rows.map((r) => ({ ...r, takedown: r.status === "match" ? takedownKit(r) : null }));
}

export async function decideSuspect(
  actorId: string,
  id: string,
  status: "match" | "not_ours",
  now: number = Date.now(),
): Promise<boolean> {
  const t = schema.restreamSuspects;
  const [before] = await db.select().from(t).where(eq(t.id, id)).limit(1);
  if (!before) return false;
  await db.update(t).set({ status, decidedBy: actorId, decidedAt: new Date(now).toISOString() }).where(eq(t.id, id));
  await writeAudit({
    actorId,
    action: "restream.suspect.update",
    targetType: "restream",
    targetId: id,
    before: { status: before.status },
    after: { status },
    meta: { url: before.url, score: before.score },
  });
  return true;
}

/** Undecided sightings that never looked like ours are dropped after a month. */
export async function pruneSuspects(now: number = Date.now()): Promise<void> {
  const t = schema.restreamSuspects;
  await db
    .delete(t)
    .where(and(eq(t.status, "open"), lt(t.lastSeenAt, new Date(now - 30 * 24 * 3600_000).toISOString())));
}
