import { PLAN_NAMES, PLAN_RANK, type TierId } from "@/lib/plans/model";

/**
 * What buying a plan will do for somebody, in the words checkout prints. The
 * behaviour itself is `upsertFromPayment` in `lib/api/subscriptions`.
 */

export interface PlanChange {
  kind: "new" | "same" | "upgrade" | "downgrade";
  /** Null when there is nothing to warn about. */
  sentence: string | null;
  /** False when a payment would be refused. */
  allowed: boolean;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Africa/Lagos",
  });

export function describeChange(input: {
  target: TierId;
  /** The highest plan running, if any. */
  current: { tier: TierId; currentPeriodEnd: string } | null;
  /** Plans being charged every month. */
  renewing: TierId[];
}): PlanChange {
  const { target, current, renewing } = input;
  const name = PLAN_NAMES[target];
  if (renewing.includes(target)) {
    return {
      kind: "same",
      sentence: "You already renew every month. Turn it off in Billing first.",
      allowed: false,
    };
  }
  if (!current) return { kind: "new", sentence: null, allowed: true };
  const held = PLAN_NAMES[current.tier];
  if (current.tier === target) {
    return {
      kind: "same",
      sentence:
        `This adds to your ${name}, which ends on ${day(current.currentPeriodEnd)}.` +
        renewing.map((t) => ` Your ${PLAN_NAMES[t]} renewal is turned off.`).join(""),
      allowed: true,
    };
  }
  if (PLAN_RANK[target] > PLAN_RANK[current.tier]) {
    return {
      kind: "upgrade",
      sentence: `${name} starts as soon as you pay. Your ${held} is not charged again, and there is no refund for the days left on it.`,
      allowed: true,
    };
  }
  return {
    kind: "downgrade",
    sentence: `Your ${held} stays until ${day(current.currentPeriodEnd)} and is not charged again. ${name} starts then. What you pay today buys your first ${name} period from that date. With Renew automatically on, ${name} is charged again a month from today.`,
    allowed: true,
  };
}
