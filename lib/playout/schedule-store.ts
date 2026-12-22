import "server-only";
import { and, eq, gt, gte, inArray, isNull, lt, lte, notInArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import type { ParsedItem } from "./validate";
import { mergeRanges, type PublishedItem, type Range } from "./guide-resolve";
import { dayBounds } from "./editor";
import type { ParsedChange, ParsedDeletion } from "./validate-sync";
import { zonedDateKey } from "@/lib/epg/grid";

/**
 * The one owner of `playout_schedule_items` and `playout_schedule_windows`.
 * Reads for the guide live here too, so there is one place that knows how the
 * published schedule is stored.
 */
const CHUNK = 500;
/** Every write that changes a programme takes the next number, which is the sync cursor. */
const nextSeq = sql`nextval('playout_change_seq')`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Change numbers must reach readers in commit order, or a reader holding cursor N
 * could miss a row numbered below N that committed later. A sequence alone cannot
 * promise that (two transactions take 5 and 6, 6 commits first). So every
 * transaction that writes a channel's programmes first takes this transaction-level
 * advisory lock for the channel and holds it to commit: numbers are then handed out
 * and committed one writer at a time per channel, and every committed row of a
 * channel is below every in-flight one. Called first in each write transaction.
 */
export async function lockChannelChanges(tx: Tx, streamId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"playout_changes:" + streamId}, 0))`);
}

function iso(v: string): string {
  return new Date(v).toISOString();
}

/**
 * Replace what a channel holds in [from, to) with `items`, in one transaction.
 *
 * One row per programme, keyed by the publisher's stable item id. The newest
 * change wins per programme (`updated_at`): an incoming item older than what is
 * stored is ignored, a newer one overwrites and revives a tombstone. A stored
 * programme that starts in the window and is not listed is tombstoned
 * (`deleted_at`), never deleted, and only when it has not changed since the
 * publisher generated the body, so a stale publisher cannot remove a newer edit.
 */
export async function replaceWindow(input: {
  streamId: string;
  from: Date;
  to: Date;
  items: ParsedItem[];
  keyId: string;
  generator?: string;
  /** When the publisher generated the body (never later than now). Default now. */
  generatedAt?: Date;
}): Promise<{ stored: number; replaced: number }> {
  const from = input.from.toISOString();
  const to = input.to.toISOString();
  const generatedAt = (input.generatedAt ?? new Date()).toISOString();
  const keep = input.items.map((i) => i.id);
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, input.streamId);
    const t = schema.playoutScheduleItems;
    const live = and(eq(t.streamId, input.streamId), isNull(t.deletedAt), gte(t.startsAt, from), lt(t.startsAt, to));
    const gone = await tx
      .update(t)
      .set({ deletedAt: generatedAt, updatedAt: generatedAt, origin: "plugin", changeSeq: nextSeq })
      .where(
        and(
          live,
          lte(t.updatedAt, generatedAt),
          keep.length ? notInArray(t.itemId, keep) : undefined,
        ),
      )
      .returning({ itemId: t.itemId });
    for (let i = 0; i < input.items.length; i += CHUNK) {
      await tx
        .insert(t)
        .values(
          input.items.slice(i, i + CHUNK).map((it) => ({
            streamId: input.streamId,
            itemId: it.id,
            startsAt: it.start.toISOString(),
            endsAt: it.end.toISOString(),
            title: it.title,
            subtitle: it.subtitle,
            kind: it.kind,
            updatedAt: it.updatedAt.toISOString(),
            deletedAt: null,
            origin: "plugin" as const,
          })),
        )
        .onConflictDoUpdate({
          target: [t.streamId, t.itemId],
          set: {
            startsAt: sql`excluded.starts_at`,
            endsAt: sql`excluded.ends_at`,
            title: sql`excluded.title`,
            subtitle: sql`excluded.subtitle`,
            kind: sql`excluded.kind`,
            // A one-way publisher sends no file or scene; keep what an editor attached unless the new kind cannot carry it.
            fileId: sql`case when excluded.kind = 'live' then null else ${t.fileId} end`,
            scene: sql`case when excluded.kind = 'file' then null else ${t.scene} end`,
            updatedAt: sql`excluded.updated_at`,
            deletedAt: sql`NULL`,
            receivedAt: sql`now()`,
            origin: sql`'plugin'`,
            changeSeq: nextSeq,
          },
          // Newest change wins per programme, and a row that would not change stays put
          // (no new sequence number), so republishing the same window is quiet.
          setWhere: sql`excluded.updated_at >= ${t.updatedAt} and (${t.deletedAt} is not null or (excluded.starts_at, excluded.ends_at, excluded.title, excluded.subtitle, excluded.kind, excluded.updated_at) is distinct from (${t.startsAt}, ${t.endsAt}, ${t.title}, ${t.subtitle}, ${t.kind}, ${t.updatedAt}))`,
        });
    }
    // A window wholly inside the new one is superseded; the new row stands for it.
    await tx
      .delete(schema.playoutScheduleWindows)
      .where(
        and(
          eq(schema.playoutScheduleWindows.streamId, input.streamId),
          gte(schema.playoutScheduleWindows.fromAt, from),
          lte(schema.playoutScheduleWindows.toAt, to),
        ),
      );
    await tx.insert(schema.playoutScheduleWindows).values({
      id: generateId("pwin"),
      streamId: input.streamId,
      fromAt: from,
      toAt: to,
      itemCount: input.items.length,
      keyId: input.keyId,
      generator: input.generator ?? null,
    });
    return { stored: input.items.length, replaced: gone.length };
  });
}

/** Windows the channel has published that touch [from, to), merged. Day marks (see `coverDays`) are windows too. */
export async function coverageBetween(streamId: string, from: string, to: string): Promise<Range[]> {
  const rows = await db
    .select({ f: schema.playoutScheduleWindows.fromAt, t: schema.playoutScheduleWindows.toAt })
    .from(schema.playoutScheduleWindows)
    .where(
      and(
        eq(schema.playoutScheduleWindows.streamId, streamId),
        lt(schema.playoutScheduleWindows.fromAt, to),
        gt(schema.playoutScheduleWindows.toAt, from),
      ),
    );
  return mergeRanges(rows.map((r) => ({ from: iso(r.f), to: iso(r.t) })));
}

/**
 * Mark the channel days (Africa/Lagos) that hold these programme starts as
 * published, so the guide shows the listed programmes there instead of the weekly
 * rotation. This is what the website editor and the plugin's two-way sync use in
 * place of a window: a day they have touched is theirs, even when it lists
 * nothing. One row per day, found again by its id, so repeat writes cost nothing.
 */
async function coverDays(tx: Tx, streamId: string, starts: string[], generator: "website" | "sync"): Promise<void> {
  const days = Array.from(new Set(starts.map((s) => zonedDateKey(new Date(s)))));
  const rows = days.flatMap((d) => {
    const b = dayBounds(d);
    return b ? [{ id: `pday_${streamId}_${d}`, streamId, fromAt: b.start, toAt: b.end, itemCount: 0, generator }] : [];
  });
  if (rows.length) await tx.insert(schema.playoutScheduleWindows).values(rows).onConflictDoNothing();
}

/**
 * Hand a channel day back to the weekly rotation: its programmes are tombstoned
 * (the plugin hears of it through the changes feed) and the day mark is removed.
 * Returns the programmes as they were.
 */
export async function releaseDay(streamId: string, dateKey: string): Promise<StoredItem[]> {
  const b = dayBounds(dateKey);
  if (!b) return [];
  const t = schema.playoutScheduleItems;
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, streamId);
    const rows = await tx
      .select()
      .from(t)
      .where(and(eq(t.streamId, streamId), isNull(t.deletedAt), gte(t.startsAt, b.start), lt(t.startsAt, b.end)));
    for (const r of rows) {
      const stamp = stampAfter(iso(r.updatedAt));
      await tx.update(t).set({ deletedAt: stamp, updatedAt: stamp, origin: "website", changeSeq: nextSeq }).where(and(eq(t.streamId, streamId), eq(t.itemId, r.itemId)));
    }
    await tx.delete(schema.playoutScheduleWindows).where(eq(schema.playoutScheduleWindows.id, `pday_${streamId}_${dateKey}`));
    return rows.map(toStoredItem);
  });
}

/** Published items starting in [from, to), in order, with the library file each one plays. */
export async function itemsBetween(
  streamId: string,
  from: string,
  to: string,
): Promise<(PublishedItem & { fileId: string | null })[]> {
  const rows = await db
    .select()
    .from(schema.playoutScheduleItems)
    .where(
      and(
        eq(schema.playoutScheduleItems.streamId, streamId),
        isNull(schema.playoutScheduleItems.deletedAt),
        gte(schema.playoutScheduleItems.startsAt, from),
        lt(schema.playoutScheduleItems.startsAt, to),
      ),
    )
    .orderBy(sql`${schema.playoutScheduleItems.startsAt} asc`);
  return rows.map((r) => ({
    itemId: r.itemId,
    title: r.title,
    subtitle: r.subtitle,
    kind: r.kind,
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
    fileId: r.kind === "file" ? r.fileId : null,
  }));
}

// ---------------------------------------------------------------------------
// Two-way sync and the website's schedule editor. Same table, same owner.
// ---------------------------------------------------------------------------

type ItemRow = typeof schema.playoutScheduleItems.$inferSelect;

/** One programme as the sync endpoints, the editor and the audit log all see it. */
export interface StoredItem {
  id: string;
  start: string;
  end: string;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
  updatedAt: string;
  deletedAt: string | null;
  origin: "website" | "plugin";
}

export function toStoredItem(r: ItemRow): StoredItem {
  return {
    id: r.itemId,
    start: iso(r.startsAt),
    end: iso(r.endsAt),
    title: r.title,
    subtitle: r.subtitle,
    kind: r.kind,
    fileId: r.fileId,
    inPointMs: r.inPointMs,
    outPointMs: r.outPointMs,
    scene: r.scene,
    updatedAt: iso(r.updatedAt),
    deletedAt: r.deletedAt ? iso(r.deletedAt) : null,
    origin: r.origin,
  };
}

/** The highest change number this channel has used (0 when it has none). */
export async function headSeq(streamId: string): Promise<number> {
  const r = await db
    .select({ m: sql<string | null>`max(${schema.playoutScheduleItems.changeSeq})` })
    .from(schema.playoutScheduleItems)
    .where(eq(schema.playoutScheduleItems.streamId, streamId));
  return Number(r[0]?.m ?? 0);
}

/**
 * Every programme starting in [from, to) that changed after `since` (all of them
 * when `since` is null), tombstones included, oldest change first.
 */
export async function changesSince(input: {
  streamId: string;
  from: string;
  to: string;
  since: number | null;
  limit: number;
}): Promise<(StoredItem & { seq: number })[]> {
  const t = schema.playoutScheduleItems;
  const rows = await db
    .select()
    .from(t)
    .where(
      and(
        eq(t.streamId, input.streamId),
        gte(t.startsAt, input.from),
        lt(t.startsAt, input.to),
        input.since != null ? gt(t.changeSeq, input.since) : undefined,
      ),
    )
    .orderBy(sql`${t.changeSeq} asc`)
    .limit(input.limit);
  return rows.map((r) => ({ ...toStoredItem(r), seq: r.changeSeq }));
}

export async function getItems(streamId: string, ids: string[]): Promise<StoredItem[]> {
  if (ids.length === 0) return [];
  const t = schema.playoutScheduleItems;
  const rows = await db.select().from(t).where(and(eq(t.streamId, streamId), inArray(t.itemId, ids)));
  return rows.map(toStoredItem);
}

/**
 * Apply the plugin's pushed edits and deletions. Latest change wins per
 * programme: an edit applies only when its `updatedAt` is strictly later than
 * the stored one (a tombstone counts at its deletion time, so a later edit
 * revives a deleted programme and an older one cannot); a deletion likewise.
 * On an exact tie the server copy stays. Anything that does not apply is
 * returned with the copy the server holds so the plugin can adopt it.
 */
export async function applyChanges(input: {
  streamId: string;
  items: ParsedChange[];
  deletions: ParsedDeletion[];
}): Promise<{ applied: string[]; rejected: { id: string; current: StoredItem }[] }> {
  const t = schema.playoutScheduleItems;
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, input.streamId);
    const applied: string[] = [];
    const lost: string[] = [];
    for (let i = 0; i < input.items.length; i += CHUNK) {
      const chunk = input.items.slice(i, i + CHUNK);
      const won = await tx
        .insert(t)
        .values(
          chunk.map((it) => ({
            streamId: input.streamId,
            itemId: it.id,
            startsAt: it.start.toISOString(),
            endsAt: it.end.toISOString(),
            title: it.title,
            subtitle: it.subtitle,
            kind: it.kind,
            fileId: it.fileId,
            inPointMs: it.inPointMs,
            outPointMs: it.outPointMs,
            scene: it.scene,
            updatedAt: it.updatedAt.toISOString(),
            deletedAt: null,
            origin: "plugin" as const,
          })),
        )
        .onConflictDoUpdate({
          target: [t.streamId, t.itemId],
          set: {
            startsAt: sql`excluded.starts_at`,
            endsAt: sql`excluded.ends_at`,
            title: sql`excluded.title`,
            subtitle: sql`excluded.subtitle`,
            kind: sql`excluded.kind`,
            fileId: sql`excluded.file_id`,
            inPointMs: sql`excluded.in_point_ms`,
            outPointMs: sql`excluded.out_point_ms`,
            scene: sql`excluded.scene`,
            updatedAt: sql`excluded.updated_at`,
            deletedAt: sql`NULL`,
            origin: sql`'plugin'`,
            receivedAt: sql`now()`,
            changeSeq: nextSeq,
          },
          // Strictly newer wins. An exact tie keeps the server copy.
          setWhere: sql`excluded.updated_at > ${t.updatedAt}`,
        })
        .returning({ itemId: t.itemId });
      const wonIds = new Set(won.map((w) => w.itemId));
      for (const it of chunk) (wonIds.has(it.id) ? applied : lost).push(it.id);
    }
    for (const d of input.deletions) {
      const done = await tx
        .update(t)
        .set({ deletedAt: d.deletedAt.toISOString(), updatedAt: d.deletedAt.toISOString(), origin: "plugin", changeSeq: nextSeq })
        .where(and(eq(t.streamId, input.streamId), eq(t.itemId, d.id), isNull(t.deletedAt), lt(t.updatedAt, d.deletedAt.toISOString())))
        .returning({ itemId: t.itemId });
      if (done.length) {
        applied.push(d.id);
        continue;
      }
      const cur = (await tx.select().from(t).where(and(eq(t.streamId, input.streamId), eq(t.itemId, d.id))).limit(1))[0];
      // Nothing stored, or already deleted: the programme is gone either way, so the plugin has converged.
      if (!cur || cur.deletedAt) applied.push(d.id);
      else lost.push(d.id);
    }
    const wonStarts = input.items.filter((i) => applied.includes(i.id)).map((i) => i.start.toISOString());
    if (wonStarts.length) await coverDays(tx, input.streamId, wonStarts, "sync");
    const rejected: { id: string; current: StoredItem }[] = [];
    if (lost.length) {
      const cur = await tx.select().from(t).where(and(eq(t.streamId, input.streamId), inArray(t.itemId, lost)));
      for (const r of cur) rejected.push({ id: r.itemId, current: toStoredItem(r) });
    }
    return { applied, rejected };
  });
}

// ---- the website's editor -------------------------------------------------

/** A strictly later stamp than `previous`, so an edit made right after another still wins. */
function stampAfter(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();
}

export interface ProgrammeInput {
  start: string;
  end: string;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
}

/** Programmes of a channel starting in [start, end), not deleted, in order. */
export async function listBetween(streamId: string, start: string, end: string): Promise<StoredItem[]> {
  const t = schema.playoutScheduleItems;
  const rows = await db
    .select()
    .from(t)
    .where(and(eq(t.streamId, streamId), isNull(t.deletedAt), gte(t.startsAt, start), lt(t.startsAt, end)))
    .orderBy(sql`${t.startsAt} asc`, sql`${t.itemId} asc`);
  return rows.map(toStoredItem);
}

export async function getLive(streamId: string, itemId: string): Promise<StoredItem | undefined> {
  const t = schema.playoutScheduleItems;
  const r = (await db.select().from(t).where(and(eq(t.streamId, streamId), eq(t.itemId, itemId), isNull(t.deletedAt))).limit(1))[0];
  return r ? toStoredItem(r) : undefined;
}

function rowValues(streamId: string, id: string, p: ProgrammeInput, updatedAt: string) {
  return {
    streamId,
    itemId: id,
    startsAt: p.start,
    endsAt: p.end,
    title: p.title,
    subtitle: p.subtitle,
    kind: p.kind,
    fileId: p.fileId,
    inPointMs: p.inPointMs,
    outPointMs: p.outPointMs,
    scene: p.scene,
    updatedAt,
    deletedAt: null,
    origin: "website" as const,
  };
}

export async function createProgramme(streamId: string, p: ProgrammeInput): Promise<StoredItem> {
  const id = crypto.randomUUID();
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, streamId);
    const [row] = await tx.insert(schema.playoutScheduleItems).values(rowValues(streamId, id, p, stampAfter())).returning();
    await coverDays(tx, streamId, [p.start], "website");
    return toStoredItem(row);
  });
}

/** Edit programmes the website owns up to now: each gets a later `updatedAt` and the website as origin. */
export async function updateProgrammes(
  streamId: string,
  patches: { id: string; changes: Partial<ProgrammeInput> }[],
): Promise<{ before: StoredItem; after: StoredItem }[]> {
  const t = schema.playoutScheduleItems;
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, streamId);
    const out: { before: StoredItem; after: StoredItem }[] = [];
    for (const p of patches) {
      const cur = (await tx.select().from(t).where(and(eq(t.streamId, streamId), eq(t.itemId, p.id), isNull(t.deletedAt))).limit(1))[0];
      if (!cur) continue;
      const before = toStoredItem(cur);
      const merged: ProgrammeInput = { ...before, ...p.changes };
      const [row] = await tx
        .update(t)
        .set({
          startsAt: merged.start,
          endsAt: merged.end,
          title: merged.title,
          subtitle: merged.subtitle,
          kind: merged.kind,
          fileId: merged.fileId,
          inPointMs: merged.inPointMs,
          outPointMs: merged.outPointMs,
          scene: merged.scene,
          updatedAt: stampAfter(before.updatedAt),
          origin: "website",
          changeSeq: nextSeq,
        })
        .where(and(eq(t.streamId, streamId), eq(t.itemId, p.id)))
        .returning();
      out.push({ before, after: toStoredItem(row) });
    }
    if (out.length) await coverDays(tx, streamId, out.map((o) => o.after.start), "website");
    return out;
  });
}

/** Tombstone programmes (the plugin hears about it through the changes feed). Returns each as it was. */
export async function deleteProgrammes(streamId: string, ids: string[]): Promise<StoredItem[]> {
  const t = schema.playoutScheduleItems;
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, streamId);
    const out: StoredItem[] = [];
    for (const id of ids) {
      const cur = (await tx.select().from(t).where(and(eq(t.streamId, streamId), eq(t.itemId, id), isNull(t.deletedAt))).limit(1))[0];
      if (!cur) continue;
      const stamp = stampAfter(iso(cur.updatedAt));
      await tx.update(t).set({ deletedAt: stamp, updatedAt: stamp, origin: "website", changeSeq: nextSeq }).where(and(eq(t.streamId, streamId), eq(t.itemId, id)));
      out.push(toStoredItem(cur));
    }
    return out;
  });
}

/**
 * Copy one channel day's programmes onto other days, in one transaction. A target
 * day that already lists programmes is refused unless `replace` is set, in which
 * case its programmes are tombstoned first. Each copy is a new programme.
 */
export async function copyDay(input: {
  streamId: string;
  from: { start: string; end: string };
  targets: { date: string; start: string; end: string; shift: (i: { start: string; end: string }) => { start: string; end: string } | null }[];
  replace: boolean;
}): Promise<
  | { ok: true; created: StoredItem[]; removed: StoredItem[] }
  | { ok: false; busy: string[] }
> {
  const t = schema.playoutScheduleItems;
  return db.transaction(async (tx) => {
    await lockChannelChanges(tx, input.streamId);
    const src = (
      await tx
        .select()
        .from(t)
        .where(and(eq(t.streamId, input.streamId), isNull(t.deletedAt), gte(t.startsAt, input.from.start), lt(t.startsAt, input.from.end)))
        .orderBy(sql`${t.startsAt} asc`)
    ).map(toStoredItem);
    const busy: string[] = [];
    const existing = new Map<string, ItemRow[]>();
    for (const tg of input.targets) {
      const rows = await tx
        .select()
        .from(t)
        .where(and(eq(t.streamId, input.streamId), isNull(t.deletedAt), gte(t.startsAt, tg.start), lt(t.startsAt, tg.end)));
      existing.set(tg.date, rows);
      if (rows.length && !input.replace) busy.push(tg.date);
    }
    if (busy.length) return { ok: false as const, busy };
    const created: StoredItem[] = [];
    const removed: StoredItem[] = [];
    for (const tg of input.targets) {
      for (const r of existing.get(tg.date) ?? []) {
        const stamp = stampAfter(iso(r.updatedAt));
        await tx.update(t).set({ deletedAt: stamp, updatedAt: stamp, origin: "website", changeSeq: nextSeq }).where(and(eq(t.streamId, input.streamId), eq(t.itemId, r.itemId)));
        removed.push(toStoredItem(r));
      }
      for (const s of src) {
        const moved = tg.shift({ start: s.start, end: s.end });
        if (!moved) continue;
        const [row] = await tx
          .insert(t)
          .values(rowValues(input.streamId, crypto.randomUUID(), { ...s, start: moved.start, end: moved.end }, stampAfter()))
          .returning();
        created.push(toStoredItem(row));
      }
    }
    await coverDays(tx, input.streamId, input.targets.map((tg) => tg.start), "website");
    return { ok: true as const, created, removed };
  });
}

/** Whole-day bounds for callers that hold a channel date. */
export { dayBounds };
