import "server-only";

import {
  PREMIUM_COMPARISONS,
  type PriceComparison,
} from "@/lib/content/premium-comparisons";
import {
  PREMIUM_PROMISES,
  type PremiumPromises,
} from "@/lib/content/premium-promises";
import {
  PLAN_CAPABILITIES,
  PLAN_DEVICES,
  PLAN_NAMES,
  type Capability,
  type TierId,
} from "@/lib/plans/model";
import { TILE_LIMIT } from "@/lib/multi-stream/rules";

export type { TierId };

export interface Tier {
  id: TierId;
  name: string;
  priceNgn: number;
  periodDays: number;
  features: string[];
  /** One-line summary for the pricing table. */
  tagline: string;
  /** Button label on the pricing card. */
  cta: string;
  /**
   * Whether it can be bought today. Decided here and nowhere else: screens show
   * only paid tiers on sale, and no payment starts or grants one that is not.
   */
  onSale: boolean;
  /** What it unlocks, from `lib/plans/model`. */
  capabilities: Capability[];
  /** Premium only: sourced prices the page sets it against (R93). */
  comparisons?: PriceComparison[];
  /** Paid tiers: what the buy button promises. */
  promises?: PremiumPromises;
  /** Paid tiers: the words beside the "Renew automatically" box, ticked and not. */
  renewal?: RenewalCopy;
}

export interface RenewalCopy {
  label: string;
  onNote: string;
  offNote: string;
}

/**
 * The ladder. A feature is listed only when it works today.
 */
const LADDER: Omit<Tier, "name" | "capabilities">[] = [
  {
    id: "free",
    priceNgn: 0,
    periodDays: 0,
    features: [
      "Watch live streams with ads",
      "Follow teams, players, and streamers",
      "Community chat (rate-limited)",
    ],
    tagline: "Watch live and the latest VODs, with ads",
    cta: "Current plan",
    onSale: true,
  },
  {
    id: "supporter",
    priceNgn: 1_500,
    periodDays: 30,
    features: [
      "A supporter badge beside your name in chat",
      "No slow mode in chat",
      "A vote in member polls",
    ],
    tagline: "Back the channel and stand out in chat",
    cta: "Become a supporter",
    onSale: true,
    promises: PREMIUM_PROMISES,
  },
  {
    id: "premium",
    priceNgn: 4_500,
    periodDays: 30,
    features: [
      "Everything in Supporter",
      "No ads anywhere, including the live channel",
      "720p and 1080p playback (free stops at 480p)",
      "Premium shows, and new episodes before everyone else",
      `Watch on ${PLAN_DEVICES.premium} screens at once`,
    ],
    tagline: "No ads, HD, premium shows and early episodes",
    cta: "Upgrade with Paystack",
    onSale: true,
    comparisons: PREMIUM_COMPARISONS,
    promises: PREMIUM_PROMISES,
  },
  {
    id: "plus",
    priceNgn: 10_000,
    periodDays: 30,
    features: [
      "Everything in Premium",
      "Host watch parties for up to 20 people",
      `Watch ${TILE_LIMIT.desktop} live streams at once on a computer, ${TILE_LIMIT.phone} on a phone`,
      `Stay signed in on ${PLAN_DEVICES.plus} devices at once`,
    ],
    tagline: `Premium on ${PLAN_DEVICES.plus} devices at once`,
    cta: "Get Premium Plus",
    // Off sale until watch parties and the multi-stream view are built and
    // merged: the owner chose to sell Premium Plus only once both exist
    // (22 December 2026, "We go with C"). Those feature PRs turn this on.
    onSale: false,
    promises: PREMIUM_PROMISES,
  },
];

const naira = (n: number) => `\u20A6${n.toLocaleString("en-NG")}`;

const NAMED: Tier[] = LADDER.map((t) => ({
  ...t,
  name: PLAN_NAMES[t.id],
  capabilities: PLAN_CAPABILITIES[t.id],
}));

export const TIERS: Tier[] = NAMED.map((t) =>
  t.priceNgn > 0
    ? {
        ...t,
        renewal: {
          label: "Renew automatically",
          onNote: `${naira(t.priceNgn)} is charged now and every month until you turn it off in Billing. Card only.`,
          offNote: `One payment for ${t.periodDays} days. Card, bank transfer or USSD.`,
        },
      }
    : t,
);

export function listTiers(): Tier[] {
  return TIERS;
}

export function getTier(id: TierId): Tier | null {
  return TIERS.find((t) => t.id === id) ?? null;
}

/**
 * The plan a payment paid for, or null. Null for a shop order (no plan), for an
 * amount under the plan's price and for a plan that is not on sale, so none of
 * them can buy a subscription.
 */
export function paidTier(payment: { plan?: string; amountNgn: number }): Tier | null {
  const tier = TIERS.find((t) => t.id === payment.plan && t.priceNgn > 0 && t.onSale);
  return tier && payment.amountNgn >= tier.priceNgn ? tier : null;
}

/** The provider plan for a tier at today's price. A new price is a new name. */
export function planNameFor(tier: Tier): string {
  return `EVO TV ${tier.name} monthly ${tier.priceNgn}`;
}

/** The tier and price a plan of ours was made for, or null for any other plan. */
export function parsePlanName(name: string | undefined): { tier: Tier; priceNgn: number } | null {
  const m = /^EVO TV (.+) monthly (\d+)$/.exec(name ?? "");
  const tier = m && TIERS.find((t) => t.name === m[1] && t.priceNgn > 0);
  return tier ? { tier, priceNgn: Number(m![2]) } : null;
}

/**
 * What a charge grants. A charge on one of our plans is held to the price the
 * plan was made for (a member keeps their price when ours changes, and keeps
 * renewing if the tier leaves sale); anything else goes through `paidTier`.
 */
export function grantFor(payment: {
  plan?: string;
  planName?: string;
  amountNgn: number;
}): Tier | null {
  const onPlan = parsePlanName(payment.planName);
  if (!onPlan) return paidTier(payment);
  return payment.amountNgn >= onPlan.priceNgn ? onPlan.tier : null;
}
