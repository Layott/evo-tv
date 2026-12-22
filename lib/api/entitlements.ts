import "server-only";
import { and, eq, inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { roleRank, RANK } from "@/lib/auth/role-catalog";
import { isStaff } from "@/lib/auth/entitlements";
import { endsAfter } from "@/lib/subscriptions/period";
import {
  accountIncludes,
  highestTier,
  PAID_TIERS,
  PLAN_CAPABILITIES,
  PLAN_DEVICES,
  type Capability,
  type TierId,
} from "@/lib/plans/model";

/**
 * What a viewer is entitled to, in one place. Which plan unlocks what is
 * `lib/plans/model`; this only finds the plan.
 *
 * Two ways to hold a plan, deliberately:
 *
 * - a **running subscription**, which is what a viewer buys, and
 * - a **role at or above `premium`**, which is how comped accounts are handled
 *   without inventing a fake payment. Staff get everything, so they can review
 *   what they moderate.
 */
export type Entitlements = Record<Capability, boolean> & {
  /** The plan they are on: the highest one running. */
  tier: TierId;
  devices: number;
  /**
   * The plan the account itself carries without paying (staff, comped), "free"
   * for everybody else. Buy buttons for it and anything below are not shown.
   */
  includedByAccount: TierId;
};

/** The entitlements of a plan, or of staff (every capability, on one device). */
function forPlan(tier: TierId, everything = false): Entitlements {
  const has = new Set<Capability>(PLAN_CAPABILITIES[everything ? "plus" : tier]);
  const all = PLAN_CAPABILITIES.plus;
  return {
    ...(Object.fromEntries(all.map((c) => [c, has.has(c)])) as Record<Capability, boolean>),
    tier,
    devices: PLAN_DEVICES[tier],
    includedByAccount: "free",
  };
}

export const NO_ENTITLEMENTS: Entitlements = forPlan("free");

/**
 * The paid plans running for each of these members. A subscription counts while
 * its period has not lapsed; `past_due` keeps the perks for the failed charge
 * grace in `lib/subscriptions/period`, and `canceled` counts too, because
 * cancelling only stops the next charge.
 */
export async function runningTiers(userIds: string[]): Promise<Map<string, TierId>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({ userId: schema.subscriptions.userId, tier: schema.subscriptions.tier })
    .from(schema.subscriptions)
    .where(
      and(
        inArray(schema.subscriptions.userId, userIds),
        inArray(schema.subscriptions.tier, PAID_TIERS as Exclude<TierId, "free">[]),
        inArray(schema.subscriptions.status, ["active", "past_due", "canceled"]),
        endsAfter(new Date().toISOString()),
      ),
    );
  const held = new Map<string, TierId>();
  for (const r of rows) held.set(r.userId, highestTier([r.tier, held.get(r.userId) ?? "free"]));
  return held;
}

export async function getEntitlements(
  userId: string | null | undefined,
  role?: string | null,
): Promise<Entitlements> {
  const paid = userId ? ((await runningTiers([userId])).get(userId) ?? "free") : "free";
  if (isStaff(role)) return { ...forPlan(paid, true), includedByAccount: "plus" };
  const comped: TierId = roleRank(role) >= RANK.premium ? "premium" : "free";
  // Paying also sets the premium role, so a role only counts as a gift when
  // nothing paid for reaches it: a one-off buyer must still be able to renew.
  const gifted = comped === "premium" && !accountIncludes(paid, "premium");
  return {
    ...forPlan(highestTier([paid, comped])),
    includedByAccount: gifted ? "premium" : "free",
  };
}
