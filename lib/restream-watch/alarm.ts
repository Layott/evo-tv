import "server-only";
import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { isFlagEnabled } from "@/lib/api/flags";
import { writeAudit } from "@/lib/api/audit-write";
import { issueSanction, rankRefusal, type IssuedSanction } from "@/lib/sanctions";
import { hasMinRole } from "@/lib/auth/role-catalog";
import { releaseAllSeats } from "@/lib/playback/seats";
import { SOURCE_ALARM_FLAG } from "./activity";
import { ALERT_SOURCE_SCORE, CURRENT_MS, FLAG_SCORE, scoreActivity } from "./scoring";
import { alertAdmins } from "./alerts";

/** The source alarm: which sources look like they are feeding a restream. The only writer of `restream_flags`. */

/** A source already alerted, or dismissed, is left alone for this long. */
const QUIET_MS = 24 * 3600_000;

export async function runSourceAlarm(now: number = Date.now()): Promise<{ on: boolean; flagged: number; alerted: number }> {
  if (!(await isFlagEnabled(SOURCE_ALARM_FLAG, true))) return { on: false, flagged: 0, alerted: 0 };
  const since = new Date(now - CURRENT_MS).toISOString();
  const rows = await db.select().from(schema.restreamActivity).where(gte(schema.restreamActivity.lastSeenAt, since));
  const flagged = scoreActivity(rows, now).filter((s) => s.score >= FLAG_SCORE);
  if (flagged.length === 0) return { on: true, flagged: 0, alerted: 0 };

  const userIds = flagged.flatMap((s) => (s.userId ? [s.userId] : []));
  const people = userIds.length
    ? await db
        .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
        .from(schema.user)
        .where(inArray(schema.user.id, userIds))
    : [];
  const codes = userIds.length
    ? await db
        .select({ userId: schema.viewerCodes.userId, code: schema.viewerCodes.code })
        .from(schema.viewerCodes)
        .where(inArray(schema.viewerCodes.userId, userIds))
        .orderBy(desc(schema.viewerCodes.lastSeenAt))
    : [];
  const existing = new Map(
    (
      await db
        .select()
        .from(schema.restreamFlags)
        .where(inArray(schema.restreamFlags.subject, flagged.map((f) => f.subject)))
    ).map((f) => [f.subject, f]),
  );

  const seen = new Date(now).toISOString();
  const toAlert: string[] = [];
  for (const source of flagged) {
    const before = existing.get(source.subject);
    const person = people.find((p) => p.id === source.userId);
    const detail = {
      accountName: person?.name ?? null,
      email: person?.email ?? null,
      viewerCode: codes.find((c) => c.userId === source.userId)?.code ?? null,
      networks: source.networks,
      userAgents: source.userAgents,
      minutes: source.minutes,
    };
    // Dealt with or dismissed stays so while it carries on, and opens again after a quiet day.
    const reopen = before && before.status !== "open" && now - Date.parse(before.lastSeenAt) > QUIET_MS;
    const status = before && !reopen ? before.status : "open";
    const values = { score: source.score, reasons: source.reasons, detail, status, lastSeenAt: seen };
    await db
      .insert(schema.restreamFlags)
      .values({ subject: source.subject, userId: source.userId, firstSeenAt: seen, ...values })
      .onConflictDoUpdate({ target: schema.restreamFlags.subject, set: values });

    const alertedRecently = before?.alertedAt && now - Date.parse(before.alertedAt) < QUIET_MS;
    if (status === "open" && source.score >= ALERT_SOURCE_SCORE && !alertedRecently) toAlert.push(source.subject);
  }

  if (toAlert.length === 0) return { on: true, flagged: flagged.length, alerted: 0 };
  const sent = await alertAdmins(
    "source",
    "A source looks like a restream",
    toAlert.length === 1 ? "One source scored high in the restream alarm." : `${toAlert.length} sources scored high in the restream alarm.`,
    now,
  );
  // Held back by the rate limit: not marked, so the next run tries again.
  if (!sent) return { on: true, flagged: flagged.length, alerted: 0 };
  await db
    .update(schema.restreamFlags)
    .set({ alertedAt: seen })
    .where(inArray(schema.restreamFlags.subject, toAlert));
  return { on: true, flagged: flagged.length, alerted: toAlert.length };
}

export async function listFlags(now: number = Date.now()) {
  const since = new Date(now - 7 * 24 * 3600_000).toISOString();
  return db
    .select()
    .from(schema.restreamFlags)
    .where(and(gte(schema.restreamFlags.lastSeenAt, since)))
    .orderBy(desc(schema.restreamFlags.lastSeenAt))
    .limit(100);
}

/** An entry carries a name and an email, so it is not kept once it has been quiet for a month. */
export async function pruneFlags(now: number = Date.now()): Promise<void> {
  const cutoff = new Date(now - 30 * 24 * 3600_000).toISOString();
  await db.delete(schema.restreamFlags).where(lt(schema.restreamFlags.lastSeenAt, cutoff));
}

async function getFlagRow(subject: string) {
  const [row] = await db.select().from(schema.restreamFlags).where(eq(schema.restreamFlags.subject, subject)).limit(1);
  return row ?? null;
}

async function setStatus(subject: string, status: "open" | "dismissed" | "actioned") {
  await db.update(schema.restreamFlags).set({ status }).where(eq(schema.restreamFlags.subject, subject));
}

export type FlagAction = "dismiss" | "end_sessions" | "ban";

export type FlagResult =
  | { ok: true; sessionsEnded: number }
  | { ok: false; refusal: "not_found" | "no_account" | "staff" | Extract<IssuedSanction, { ok: false }>["refusal"] };

/** One click from the alarm list. Every outcome that changes something is audited with both sides. */
export async function actOnFlag(
  actor: { id: string; role: string },
  subject: string,
  action: FlagAction,
  /** The admin has been told the account is staff and still means it. */
  confirmStaff = false,
): Promise<FlagResult> {
  const flag = await getFlagRow(subject);
  if (!flag) return { ok: false, refusal: "not_found" };
  let sessionsEnded = 0;

  if (action !== "dismiss") {
    if (!flag.userId) return { ok: false, refusal: "no_account" };
    const [target] = await db
      .select({ role: schema.user.role })
      .from(schema.user)
      .where(eq(schema.user.id, flag.userId))
      .limit(1);
    if (!target) return { ok: false, refusal: "not_found" };
    const refusal = rankRefusal(actor, flag.userId, target.role ?? "user");
    if (refusal) return { ok: false, refusal };
    if (!confirmStaff && hasMinRole(target.role, "support_admin")) return { ok: false, refusal: "staff" };
    if (action === "ban") {
      const issued = await issueSanction({
        actor,
        targetUserId: flag.userId,
        kind: "banned",
        reason: `Restream alarm: ${flag.reasons.join("; ")}`.slice(0, 500),
      });
      if (!issued.ok) return { ok: false, refusal: issued.refusal };
      sessionsEnded = issued.sessionsRevoked;
    } else {
      const ended = await db
        .delete(schema.session)
        .where(eq(schema.session.userId, flag.userId))
        .returning({ id: schema.session.id });
      sessionsEnded = ended.length;
      await writeAudit({
        actorId: actor.id,
        action: "restream.sessions.end",
        targetType: "user",
        targetId: flag.userId,
        before: { activeSessions: sessionsEnded },
        after: { activeSessions: 0 },
      });
    }
    await releaseAllSeats(flag.userId);
  }

  const status = action === "dismiss" ? "dismissed" : "actioned";
  await setStatus(subject, status);
  await writeAudit({
    actorId: actor.id,
    action: "restream.flag.update",
    targetType: "restream",
    targetId: subject,
    before: { status: flag.status },
    after: { status },
    meta: { action, score: flag.score },
  });
  return { ok: true, sessionsEnded };
}
