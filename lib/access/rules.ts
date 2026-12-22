/**
 * Pay per view: who may play what. The one place that answers it, pure so every rule is proven by tests
 * (tests/unit/access-rules.test.ts). lib/access/service.ts loads the facts; this decides.
 *
 * An item with no option on sale is free here, and the usual rules (signed in, Premium, release date) apply to it
 * unchanged. An item with an option on sale is played only by a buyer, by a member the admin included, or by staff.
 */
import type { TierId } from "@/lib/plans/model";

export const ITEM_TYPES = ["stream", "vod", "episode"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const INCLUDED_FOR = ["none", "plus", "premium"] as const;
export type IncludedFor = (typeof INCLUDED_FOR)[number];

export interface SaleState {
  includedFor: IncludedFor;
  /** When the earliest option still on sale was made. Replays of broadcasts that ended before this stay as they were. */
  since: string;
}

export interface OwnedPass {
  itemType: ItemType;
  itemId: string;
  includesReplay: boolean;
  /** ISO, or null for access forever. */
  expiresAt: string | null;
}

export interface PaidBook {
  /** Keys from `itemKey`, only for items with at least one option on sale. */
  onSale: ReadonlyMap<string, SaleState>;
  /** This viewer's paid purchases, expired ones included: `decide` reads the clock. */
  passes: readonly OwnedPass[];
  staff: boolean;
  tier: TierId;
}

export const EMPTY_BOOK: PaidBook = { onSale: new Map(), passes: [], staff: false, tier: "free" };

export const itemKey = (type: ItemType, id: string) => `${type}:${id}`;

export interface Target {
  type: ItemType;
  id: string;
  /** Set for the replay of a broadcast: its channel, and when that broadcast ended. */
  replayOf?: { streamId: string; endedAt: string } | null;
}

export type Grant = "free" | "purchase" | "member" | "staff";

export type Decision =
  /** Not sold: the ordinary rules decide. */
  | { paid: false }
  | { paid: true; allowed: true; grant: Exclude<Grant, "free">; expiresAt: string | null }
  | { paid: true; allowed: false };

function memberIncluded(includedFor: IncludedFor, tier: TierId): boolean {
  if (includedFor === "premium") return tier === "premium" || tier === "plus";
  if (includedFor === "plus") return tier === "plus";
  return false;
}

/** The longest running of the passes, forever winning; null when none is running. */
function running(passes: readonly OwnedPass[], now: number): { expiresAt: string | null } | null {
  let best: string | null | undefined;
  for (const p of passes) {
    if (p.expiresAt !== null && Date.parse(p.expiresAt) <= now) continue;
    if (p.expiresAt === null) return { expiresAt: null };
    if (best === undefined || Date.parse(p.expiresAt) > Date.parse(best!)) best = p.expiresAt;
  }
  return best === undefined ? null : { expiresAt: best };
}

export function decide(book: PaidBook, target: Target, now: number = Date.now()): Decision {
  const own = book.onSale.get(itemKey(target.type, target.id));
  const replay = target.replayOf ?? null;
  const channel = replay ? book.onSale.get(itemKey("stream", replay.streamId)) : undefined;
  // A broadcast that was over before its channel started selling was free to watch, and its replay stays so.
  const inherited =
    channel && replay && Date.parse(replay.endedAt) >= Date.parse(channel.since) ? channel : undefined;
  if (!own && !inherited) return { paid: false };

  if (book.staff) return { paid: true, allowed: true, grant: "staff", expiresAt: null };

  const passes = book.passes.filter(
    (p) =>
      (p.itemType === target.type && p.itemId === target.id) ||
      (inherited && p.itemType === "stream" && p.itemId === replay!.streamId && p.includesReplay),
  );
  const held = running(passes, now);
  if (held) return { paid: true, allowed: true, grant: "purchase", expiresAt: held.expiresAt };

  for (const sale of [own, inherited]) {
    if (sale && memberIncluded(sale.includedFor, book.tier)) {
      return { paid: true, allowed: true, grant: "member", expiresAt: null };
    }
  }
  return { paid: true, allowed: false };
}

export function expiryFor(paidAt: number, accessDays: number | null): string | null {
  return accessDays === null ? null : new Date(paidAt + accessDays * 86_400_000).toISOString();
}

/** A video as a target. A replay ended when its broadcast did: the start it is dated by, plus its length. */
export function vodTarget(vod: {
  id: string;
  streamId: string | null;
  isReplay?: boolean;
  publishedAt: string;
  durationSec: number;
}): Target {
  const replayOf =
    vod.isReplay && vod.streamId
      ? { streamId: vod.streamId, endedAt: new Date(Date.parse(vod.publishedAt) + vod.durationSec * 1000).toISOString() }
      : null;
  return { type: "vod", id: vod.id, replayOf };
}
