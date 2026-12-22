/** The YouTube Data API's daily allowance. Pure: the count itself is kept in `restream_state`. */

export const SEARCH_COST = 100;
export const DAILY_QUOTA = 10_000;
/** Stop before the allowance does, leaving room for anything else using the same key. */
export const DEFAULT_BUDGET = 9_000;
/** Searches in one run; the words searched longest ago go first, so a long list takes turns. */
export const MAX_SEARCHES_PER_RUN = 5;

export interface QuotaDay {
  day: string;
  used: number;
}

/** Google's quota day turns over at midnight in California. */
export function quotaDay(now: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(now));
}

export function budgetFrom(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && value ? Math.min(n, DAILY_QUOTA) : DEFAULT_BUDGET;
}

export function usedToday(state: QuotaDay | null, now: number): number {
  return state && state.day === quotaDay(now) ? state.used : 0;
}

/** How many of the wanted searches fit what is left of today's budget. */
export function searchesAllowed(wanted: number, used: number, budget: number): number {
  return Math.max(0, Math.min(wanted, MAX_SEARCHES_PER_RUN, Math.floor((budget - used) / SEARCH_COST)));
}
