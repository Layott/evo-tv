/**
 * Paid access against the real local database: skipped without DATABASE_URL.
 * The promise on the buy button is "you keep the days you paid for", and the
 * other half is that they end.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

const run = describe.skipIf(!process.env.DATABASE_URL);
const userId = `test_premium_${Date.now()}`;

run("premium access", () => {
  let dbm: typeof import("@/lib/db");
  let subs: typeof import("@/lib/api/subscriptions");
  let ent: typeof import("@/lib/api/entitlements");

  const role = async () =>
    (
      await dbm.db
        .select({ role: dbm.schema.user.role })
        .from(dbm.schema.user)
        .where(eq(dbm.schema.user.id, userId))
    )[0]!.role;
  const pay = (ref: string) =>
    subs.upsertFromPayment({ userId, provider: "mock", providerSubId: ref, priceNgn: 4500 });

  beforeAll(async () => {
    dbm = await import("@/lib/db");
    subs = await import("@/lib/api/subscriptions");
    ent = await import("@/lib/api/entitlements");
    await dbm.db.insert(dbm.schema.user).values({
      id: userId,
      name: "Premium test",
      email: `${userId}@example.com`,
    });
  });

  afterAll(async () => {
    await dbm.db.delete(dbm.schema.user).where(eq(dbm.schema.user.id, userId));
  });

  it("adds days once per payment, keeps them after cancel, then ends", async () => {
    const first = await pay("ref_1");
    expect((await pay("ref_1")).currentPeriodEnd).toBe(first.currentPeriodEnd);
    const second = await pay("ref_2");
    const added = Date.parse(second.currentPeriodEnd) - Date.parse(first.currentPeriodEnd);
    expect(added).toBe(30 * 86_400_000);

    await subs.cancelSubscription(userId);
    expect((await ent.getEntitlements(userId, await role())).adFree).toBe(true);


    // Only this user's row is moved into the past, so nobody else lapses.
    await dbm.db
      .update(dbm.schema.subscriptions)
      .set({ currentPeriodEnd: new Date(Date.now() - 1000).toISOString() })
      .where(eq(dbm.schema.subscriptions.userId, userId));
    await subs.lapseEndedSubscriptions();
    expect(await role()).toBe("user");
    expect((await ent.getEntitlements(userId, await role())).adFree).toBe(false);
  });
});
