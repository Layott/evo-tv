/**
 * The viewer plans and what each one unlocks, decided here and nowhere else.
 *
 * Every gate asks for a capability, never for a plan by name, so moving a perk
 * between plans is one line in this file. Prices, words and whether a plan is
 * on sale live in `lib/api/tiers`. Safe to import in the browser.
 */

export type TierId = "free" | "supporter" | "premium" | "plus";

export type Capability =
  /** Marked as a member beside their name in chat. */
  | "supporterBadge"
  | "noSlowMode"
  | "memberPolls"
  /** No ads on replays and videos. Nothing serves ads there yet. */
  | "adFreeVod"
  /** No ads anywhere, the live channel included. */
  | "adFree"
  | "hdPlayback"
  | "premiumContent"
  | "earlyAccess"
  | "hostWatchParty"
  | "multiStream";

/** Higher ranks contain everything in the ranks below them. */
export const PLAN_RANK: Record<TierId, number> = { free: 0, supporter: 1, premium: 2, plus: 3 };

export const PLAN_NAMES: Record<TierId, string> = {
  free: "Free",
  supporter: "Supporter",
  premium: "Premium",
  plus: "Premium Plus",
};

const SUPPORTER: Capability[] = ["supporterBadge", "noSlowMode", "memberPolls", "adFreeVod"];
const PREMIUM: Capability[] = [...SUPPORTER, "adFree", "hdPlayback", "premiumContent", "earlyAccess"];
const PLUS: Capability[] = [...PREMIUM, "hostWatchParty", "multiStream"];

export const PLAN_CAPABILITIES: Record<TierId, Capability[]> = {
  free: [],
  supporter: SUPPORTER,
  premium: PREMIUM,
  plus: PLUS,
};

/** How many screens an account has: devices that may stay signed in, and that may play at the same time. */
export const PLAN_DEVICES: Record<TierId, number> = { free: 1, supporter: 1, premium: 2, plus: 3 };

export const PAID_TIERS: TierId[] = ["supporter", "premium", "plus"];

/** Plans that carry the `premium` account role, which unlocks all of Premium by itself. */
export const ROLE_TIERS: TierId[] = PAID_TIERS.filter((t) => PLAN_RANK[t] >= PLAN_RANK.premium);

/** Whether a plan held at `included` already contains everything `tier` sells. */
export const accountIncludes = (included: TierId, tier: TierId): boolean =>
  PLAN_RANK[included] >= PLAN_RANK[tier];

export const isTierId = (value: unknown): value is TierId =>
  typeof value === "string" && Object.hasOwn(PLAN_RANK, value);

export function highestTier(tiers: readonly string[]): TierId {
  return tiers
    .filter(isTierId)
    .reduce<TierId>((best, t) => (PLAN_RANK[t] > PLAN_RANK[best] ? t : best), "free");
}
