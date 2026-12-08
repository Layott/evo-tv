import { z } from "zod";

/**
 * Body rules of the playout API, v1. One owner: the route and the tests both
 * call these, and docs/PLAYOUT-API.md states the same numbers.
 */
export const MAX_ITEMS = 5000;
export const MAX_WINDOW_DAYS = 62;
export const MAX_BODY_BYTES = 2_500_000;

const iso = z
  .string()
  .max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)) && /^\d{4}-\d{2}-\d{2}T/.test(s), "must be an ISO 8601 date and time");

const itemSchema = z.object({
  id: z.string().min(1).max(100),
  start: iso,
  end: iso,
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).optional().default(""),
  kind: z.enum(["file", "live"]),
  /** Optional: when this programme last changed at the publisher. Default is when we receive it. */
  updatedAt: iso.optional(),
});

export const scheduleSchema = z.object({
  format: z.literal("evotv-playout-schedule"),
  version: z.literal(1),
  channel: z.string().max(200).optional(),
  generator: z.string().max(200).optional(),
  timezone: z.string().max(80).optional(),
  generatedAt: iso.optional(),
  from: iso,
  to: iso,
  items: z.array(itemSchema).max(MAX_ITEMS),
});

export type ScheduleBody = z.infer<typeof scheduleSchema>;

export interface ParsedItem {
  id: string;
  start: Date;
  end: Date;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  /** Never later than `now`: a publisher clock running ahead cannot outrank every later change. */
  updatedAt: Date;
}

export type ScheduleCheck =
  | { ok: true; from: Date; to: Date; items: ParsedItem[]; generatedAt: Date }
  | { ok: false; message: string };

function firstIssue(err: z.ZodError): string {
  const i = err.issues[0];
  const path = i.path.length ? i.path.join(".") : "body";
  return `${path}: ${i.message}`;
}

/**
 * Everything the contract says about a schedule body. Overlapping items are
 * allowed (a live segment can sit over a file); only the window, the order and
 * the per-item rules are checked.
 */
export function checkSchedule(raw: unknown, now: Date = new Date()): ScheduleCheck {
  const parsed = scheduleSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  const b = parsed.data;
  const from = new Date(b.from);
  const to = new Date(b.to);
  if (!(to.getTime() > from.getTime())) return { ok: false, message: "to must be after from" };
  if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000) {
    return { ok: false, message: `the window may not be longer than ${MAX_WINDOW_DAYS} days` };
  }
  const items: ParsedItem[] = [];
  const seen = new Set<string>();
  let prev = -Infinity;
  const gen = b.generatedAt ? new Date(b.generatedAt) : now;
  const genAt = gen.getTime() > now.getTime() ? now : gen;
  for (let i = 0; i < b.items.length; i++) {
    const it = b.items[i];
    const start = new Date(it.start);
    const end = new Date(it.end);
    if (!(end.getTime() > start.getTime())) return { ok: false, message: `items.${i}: end must be after start` };
    if (start.getTime() < from.getTime() || start.getTime() >= to.getTime()) {
      return { ok: false, message: `items.${i}: start is outside the window [from, to)` };
    }
    if (start.getTime() < prev) return { ok: false, message: `items.${i}: items must be sorted by start` };
    prev = start.getTime();
    if (seen.has(it.id)) return { ok: false, message: `items.${i}: duplicate id (an item id is one programme)` };
    seen.add(it.id);
    // An item with no stamp of its own was last changed no later than the body was generated, so a
    // website edit made after generation (but before arrival) is newer and is not overwritten.
    const changed = it.updatedAt ? new Date(it.updatedAt) : genAt;
    items.push({
      id: it.id,
      start,
      end,
      title: it.title,
      subtitle: it.subtitle ?? "",
      kind: it.kind,
      updatedAt: changed.getTime() > now.getTime() ? now : changed,
    });
  }
  return { ok: true, from, to, items, generatedAt: genAt };
}

export const nowAiringSchema = z
  .object({
    live: z.boolean(),
    title: z.string().min(1).max(200).optional(),
    subtitle: z.string().max(300).optional(),
    startedAt: iso.optional(),
    endsAt: iso.optional(),
    itemId: z.string().max(100).optional(),
    kind: z.enum(["file", "live"]).optional(),
  })
  .refine((v) => !v.live || !!v.title, { message: "title is required when live is true", path: ["title"] });

export type NowAiringBody = z.infer<typeof nowAiringSchema>;

export function checkNowAiring(raw: unknown): { ok: true; body: NowAiringBody } | { ok: false; message: string } {
  const p = nowAiringSchema.safeParse(raw);
  return p.success ? { ok: true, body: p.data } : { ok: false, message: firstIssue(p.error) };
}
