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
  /** Premium only: sourced prices the page sets it against (R93). */
  comparisons?: PriceComparison[];
  /** Premium only: what the buy button promises. */
  promises?: PremiumPromises;
}

/**
 * Data-driven subscription tiers. Phase 1E only shipped a hardcoded Premium
 * tier; this exposes the full ladder so the UI / checkout can render them.
 */
export const TIERS: Tier[] = [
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
  },
];

export function listTiers(): Tier[] {
  return TIERS;
}

export function getTier(id: TierId): Tier | null {
  return TIERS.find((t) => t.id === id) ?? null;
}

/**
 * The plan a payment paid for, or null. Null for a shop order (no plan) and for
 * an amount under the plan's price, so neither can buy a subscription.
 */
export function paidTier(payment: { plan?: string; amountNgn: number }): Tier | null {
  const tier = TIERS.find((t) => t.id === payment.plan && t.priceNgn > 0);
  return tier && payment.amountNgn >= tier.priceNgn ? tier : null;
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
