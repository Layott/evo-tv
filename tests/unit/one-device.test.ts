import { describe, expect, it, vi, beforeEach } from "vitest";

import { endOtherSessions } from "@/lib/auth/one-device";

/**
 * The rule is small and the cost of getting it wrong is not: delete the wrong
 * row and the person signing in is signed out of the session they just created.
 */

const state = {
  enabled: true as boolean,
  devices: 1,
  deleted: [] as string[][],
};

vi.mock("server-only", () => ({}));

vi.mock("@/lib/api/flags", () => ({
  isFlagEnabled: async (_key: string, fallback: boolean) => state.enabled ?? fallback,
}));

vi.mock("@/lib/api/entitlements", () => ({
  getEntitlements: async () => ({ devices: state.devices }),
}));

vi.mock("@/lib/db", () => {
  const older = [{ id: "s_old_1" }, { id: "s_old_2" }, { id: "s_old_3" }];
  return {
    schema: { session: {}, user: {} },
    db: {
      select: () => ({
        from: () => ({
          where: () => Object.assign(Promise.resolve([{ role: "user" }]), { orderBy: async () => older }),
        }),
      }),
      delete: () => ({
        where: (clause: { ids: string[] }) => ({
          returning: async () => {
            state.deleted.push(clause.ids);
            return clause.ids;
          },
        }),
      }),
    },
  };
});

vi.mock("drizzle-orm", () => ({
  and: () => ({}),
  desc: () => ({}),
  eq: () => ({}),
  ne: () => ({}),
  inArray: (_col: unknown, ids: string[]) => ({ ids }),
}));


describe("endOtherSessions", () => {
  beforeEach(() => {
    state.deleted = [];
    state.enabled = true;
    state.devices = 1;
  });

  it("ends every older session on a one device plan", async () => {
    expect(await endOtherSessions("user_1", "s_new")).toBe(3);
    expect(state.deleted).toEqual([["s_old_1", "s_old_2", "s_old_3"]]);
  });

  it("keeps the two newest besides this one on a three device plan", async () => {
    state.devices = 3;
    expect(await endOtherSessions("user_1", "s_new")).toBe(1);
    expect(state.deleted).toEqual([["s_old_3"]]);
  });

  it("does nothing when an operator has switched it off", async () => {
    state.enabled = false;
    const count = await endOtherSessions("user_1", "s_new");
    expect(count).toBe(0);
    expect(state.deleted).toEqual([]);
  });
});
