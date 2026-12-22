import "server-only";

import {
  PREMIUM_COMPARISONS,
  type PriceComparison,
} from "@/lib/content/premium-comparisons";
import {
  PREMIUM_PROMISES,
  type PremiumPromises,
} from "@/lib/content/premium-promises";

export type TierId = "free" | "supporter" | "premium" | "pro";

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
  /** Premium only: sourced prices the page sets it against (R93). */
  comparisons?: PriceComparison[];
  /** Premium only: what the buy button promises. */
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
 * Data-driven subscription tiers. Phase 1E only shipped a hardcoded Premium
 * tier; this exposes the full ladder so the UI / checkout can render them.
 */
const LADDER: Tier[] = [
  {
    id: "free",
    name: "Free",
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
    name: "Supporter",
    priceNgn: 1_500,
    periodDays: 30,
    features: [
      "Ad-free home feed",
      "Supporter badge in chat",
      "Early access to VOD drops",
    ],
    tagline: "Back the channel, lose the feed ads",
    cta: "Become a supporter",
    // Owner, 22 December 2026: not sold until its perks are decided.
    onSale: false,
  },
  {
    id: "premium",
    name: "Premium",
    priceNgn: 4_500,
    periodDays: 30,
    features: [
      "No ad breaks on the live channel",
      "720p and 1080p playback (free stops at 480p)",
      "Premium shows, and new episodes before everyone else",
      "No slow mode in chat",
      "A vote in Premium-only polls",
    ],
    tagline: "No ads, HD, premium shows and early episodes",
    cta: "Upgrade with Paystack",
    onSale: true,
    comparisons: PREMIUM_COMPARISONS,
    promises: PREMIUM_PROMISES,
  },
  {
    id: "pro",
    name: "Pro",
    priceNgn: 12_000,
    periodDays: 30,
    features: [
      "Everything in Premium",
      "Creator analytics dashboard",
      "Priority stream ingest slot",
      "Early API access",
    ],
    tagline: "For creators: analytics, ingest priority, API",
    cta: "Go Pro",
    // Owner, 22 December 2026: not sold until its perks are decided.
    onSale: false,
  },
];

const naira = (n: number) => `\u20A6${n.toLocaleString("en-NG")}`;

export const TIERS: Tier[] = LADDER.map((t) =>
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

/**
 * Map a paid amount (NGN) back to the closest tier. Used when processing
 * webhook callbacks that only carry the charged amount.
 */
export function tierOf(priceNgn: number): Tier {
  // Exact match first.
  const exact = TIERS.find((t) => t.priceNgn === priceNgn);
  if (exact) return exact;
  // Otherwise pick the highest paid tier whose price is <= charged amount.
  const paid = TIERS.filter((t) => t.priceNgn > 0 && t.priceNgn <= priceNgn).sort(
    (a, b) => b.priceNgn - a.priceNgn
  );
  return paid[0] ?? TIERS[0]!;
}
