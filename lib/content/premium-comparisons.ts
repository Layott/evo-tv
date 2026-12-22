/**
 * Real Nigerian prices that Premium is set against on /upgrade, the paywall and
 * checkout (R93). Served by GET /api/tiers so no client keeps its own copy.
 *
 * Every row was read from the provider's own page on `checkedOn`. A price that
 * cannot be confirmed there is removed, never estimated. Recheck them when the
 * Premium price changes, and at least every few months.
 */

export interface PriceComparison {
  item: string;
  priceNgn: number;
  source: string;
  sourceUrl: string;
  checkedOn: string;
}

export const PREMIUM_COMPARISONS: PriceComparison[] = [
  {
    // "Monthly Plans 7GB, 2GB for All Night Streaming, valid for 30 days: N3,500"
    item: "MTN 7GB monthly data plan",
    priceNgn: 3_500,
    source: "MTN Nigeria",
    sourceUrl: "https://www.mtn.ng/data/data-plans/",
    checkedOn: "2026-12-22",
  },
  {
    // "Get GOtv Starter: NGN 6,000 Monthly"
    item: "GOtv Starter, one month",
    priceNgn: 6_000,
    source: "GOtv Nigeria",
    sourceUrl: "https://www.gotvafrica.com/en-ng",
    checkedOn: "2026-12-22",
  },
  {
    // "Pricing (Nigerian Naira) Mobile: 2,500 NGN / month"
    item: "Netflix Mobile, one month",
    priceNgn: 2_500,
    source: "Netflix Help Centre",
    sourceUrl: "https://help.netflix.com/en/node/24926/ng",
    checkedOn: "2026-12-22",
  },
];
