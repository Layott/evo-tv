/**
 * The player's screen and the code on it, through the real routes and the local database (skipped without
 * DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import { NextRequest } from "next/server";

const me = vi.hoisted(() => ({
  session: null as null | { user: { id: string; role: string }; session: { id: string } },
  staff: null as null | { id: string },
}));
vi.mock("@/lib/auth/guards", () => ({
  getSession: async () => me.session,
  requireMinRole: async () =>
    me.staff ? { ok: true, user: me.staff, role: "moderator" } : { ok: false, response: new Response("no", { status: 403 }) },
}));

const run = describe.skipIf(!process.env.DATABASE_URL);
const stamp = `test_seat_${Date.now()}`;

run("playback seat and viewer code", () => {
  let dbm: typeof import("@/lib/db");
  let seat: typeof import("@/app/api/playback/seat/route");
  let lookup: typeof import("@/app/api/admin/viewer-codes/route");

  const call = (deviceId: string, method: "POST" | "DELETE" = "POST") =>
    seat[method](new NextRequest("http://test/api/playback/seat", { method, body: JSON.stringify({ deviceId }) }));
  const find = (code: string) => lookup.GET(new NextRequest(`http://test/api/admin/viewer-codes?code=${code}`));
  const signIn = (sessionId: string) => {
    me.session = { user: { id: stamp, role: "user" }, session: { id: `${stamp}_${sessionId}` } };
  };

  beforeAll(async () => {
    dbm = await import("@/lib/db");
    seat = await import("@/app/api/playback/seat/route");
    lookup = await import("@/app/api/admin/viewer-codes/route");
    await dbm.db.insert(dbm.schema.user).values({ id: stamp, name: "Seat test", email: `${stamp}@x.test`, role: "user" });
    await dbm.db.insert(dbm.schema.session).values(
      ["a", "b"].map((s) => ({
        id: `${stamp}_${s}`,
        userId: stamp,
        token: `${stamp}_${s}`,
        expiresAt: new Date(Date.now() + 600_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
  });

  afterAll(async () => {
    await dbm.db.delete(dbm.schema.auditLog).where(like(dbm.schema.auditLog.actorId, `${stamp}%`));
    await dbm.db.delete(dbm.schema.user).where(eq(dbm.schema.user.id, stamp));
  });

  it("lets one free screen play, refuses the second with a sentence, then hands it over", async () => {
    signIn("a");
    const first = await (await call("device-aaaa")).json();
    expect(first.data.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(first.data.code).not.toContain(stamp);

    signIn("b");
    const refused = await call("device-bbbb");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      code: "SCREEN_LIMIT",
      message: "You are already watching on 1 screen. Stop it to watch here.",
    });

    signIn("a");
    await call("device-aaaa", "DELETE");
    signIn("b");
    expect((await call("device-bbbb")).status).toBe(200);
  });

  it("answers a signed-out caller with no code and refuses a bad device id", async () => {
    me.session = null;
    expect(await (await call("device-aaaa")).json()).toEqual({ status: "ok", data: { code: null } });
    expect((await call("x")).status).toBe(422);
  });

  it("resolves a code for staff only, after the session has ended, and writes the lookup down", async () => {
    signIn("a");
    await dbm.db.delete(dbm.schema.session).where(eq(dbm.schema.session.id, `${stamp}_b`));
    const { code } = (await (await call("device-aaaa")).json()).data;
    await dbm.db.delete(dbm.schema.session).where(eq(dbm.schema.session.userId, stamp));

    expect((await find(code)).status).toBe(403);
    me.staff = { id: stamp };
    const typed = code.toLowerCase().replace("-", " ");
    const found = await (await find(encodeURIComponent(typed))).json();
    expect(found.data.match).toMatchObject({ userId: stamp, email: `${stamp}@x.test` });
    expect((await find("nope")).status).toBe(422);

    const audit = await dbm.db.select().from(dbm.schema.auditLog).where(eq(dbm.schema.auditLog.actorId, stamp));
    expect(audit.map((a) => a.action)).toEqual(["viewer_code.lookup"]);
  });
});
