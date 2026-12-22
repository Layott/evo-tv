/**
 * What a discount code is worth and when it may be used. Decided here only: the
 * quote, the order and the tests all call these. Pure, so the client may import
 * the limits too.
 */

export const CODE_PATTERN = /^[A-Z0-9-]{4,32}$/;
/** An order with a code still waiting for payment holds its use this long. */
export const HOLD_MINUTES = 30;
/** A code never takes the items below this: the provider cannot charge nothing. */
export const MIN_ITEMS_CHARGE_NGN = 100;

export type DiscountKind = "percent" | "fixed";

export type DiscountRefusal =
  | "CODE_NOT_FOUND"
  | "CODE_PAUSED"
  | "CODE_NOT_STARTED"
  | "CODE_EXPIRED"
  | "CODE_MIN_ORDER"
  | "CODE_USED_UP"
  | "CODE_ALREADY_USED"
  | "CODE_PENDING";

export const REFUSAL_MESSAGES: Record<DiscountRefusal, string> = {
  CODE_NOT_FOUND: "That code is not valid.",
  CODE_PAUSED: "That code is not active right now.",
  CODE_NOT_STARTED: "That code has not started yet.",
  CODE_EXPIRED: "That code has expired.",
  CODE_MIN_ORDER: "Your order is below the minimum for that code.",
  CODE_USED_UP: "That code has been used up.",
  CODE_ALREADY_USED: "You have already used that code.",
  CODE_PENDING: `An order with this code is waiting for payment. Finish it, or try again in ${HOLD_MINUTES} minutes.`,
};

export function normalizeCode(input: string): string {
  return input.trim().toUpperCase();
}

export function amountOff(kind: DiscountKind, value: number, subtotalNgn: number): number {
  const raw = kind === "percent" ? Math.round((subtotalNgn * value) / 100) : value;
  return Math.max(0, Math.min(raw, subtotalNgn - MIN_ITEMS_CHARGE_NGN));
}

export interface CodeTerms {
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  minOrderNgn: number | null;
  maxUses: number | null;
  maxUsesPerUser: number | null;
}

/** Orders that hold a use: paid ones, and unpaid ones still inside the hold. */
export interface Uses {
  total: number;
  mine: number;
  /** How many of `mine` are still waiting for payment. */
  minePending: number;
}

export function refusalFor(
  code: CodeTerms,
  uses: Uses,
  subtotalNgn: number,
  now: Date,
): DiscountRefusal | null {
  if (!code.active) return "CODE_PAUSED";
  if (code.startsAt && now < code.startsAt) return "CODE_NOT_STARTED";
  if (code.endsAt && now >= code.endsAt) return "CODE_EXPIRED";
  if (code.minOrderNgn && subtotalNgn < code.minOrderNgn) return "CODE_MIN_ORDER";
  if (code.maxUsesPerUser !== null && uses.mine >= code.maxUsesPerUser) {
    return uses.minePending > 0 ? "CODE_PENDING" : "CODE_ALREADY_USED";
  }
  if (code.maxUses !== null && uses.total >= code.maxUses) return "CODE_USED_UP";
  return null;
}
