import { createSign, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Role invitations through the real sign-up and sign-in endpoints, against a
 * real Postgres. Runs only when ROLES_TEST_DATABASE_URL points at a migrated
 * database; every row it makes carries the `rit_` mark and is removed after.
 */
const URL_ = process.env.ROLES_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) {
  process.env.DATABASE_URL = URL_;
  process.env.AUTH_SECRET = "role-invitation-test-secret-role-invitation";
  process.env.BETTER_AUTH_URL = "http://localhost:3060";
  process.env.GOOGLE_CLIENT_ID = "rit-client";
  process.env.GOOGLE_CLIENT_SECRET = "rit-secret";
}

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/lib/email/send", () => ({
  sendEmail: async (m: { to: string; subject: string; text: string }) => {
    mail.sent.push(m);
    return { id: "test", via: "console" };
  },
}));
vi.mock("@/lib/bot-check", () => ({
  BOT_CHECK_HEADER: "x-bot-check",
  BOT_CHECK_MESSAGES: { BOT_CHECK_REQUIRED: "Required.", BOT_CHECK_FAILED: "Failed." },
  verifyBotCheck: async () => ({ ok: true }),
}));
const who = vi.hoisted(() => ({ id: "", role: "admin" }));
vi.mock("@/lib/auth/guards", () => ({
  getSession: async () => null,
  requireMinRole: async () => ({ ok: true, user: { id: who.id, name: "Ada <b>Admin</b>" }, role: who.role }),
}));

const STAMP = Date.now().toString(36);
const ADMIN = `rit_admin_${STAMP}`;
const SECOND = `rit_second_${STAMP}`;
const at = (n: string) => `rit_${n}_${STAMP}@example.invalid`;
const PASSWORD = "correct-horse-battery";

run("role invitations (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let auth: typeof import("@/lib/auth")["auth"];
  let promote: typeof import("@/app/api/admin/users/promote/route");
  let one: typeof import("@/app/api/admin/role-invitations/[id]/route");
  let resend: typeof import("@/app/api/admin/role-invitations/[id]/resend/route");
  let open: typeof import("@/app/api/account/invitation/route");
  let roster: typeof import("@/app/api/admin/users/route");
  let bulk: typeof import("@/app/api/admin/users/bulk/route");
  let eq: typeof import("drizzle-orm").eq;
  let ip = 0;

  const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const realFetch = globalThis.fetch;

  const send = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost:3060${url}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const grant = async (email: string, role: string) => {
    const res = await promote.POST(send("POST", "/api/admin/users/promote", { email, role }));
    return { status: res.status, json: await res.json() };
  };
  const tokenFor = (email: string) => {
    const message = [...mail.sent].reverse().find((m) => m.to === email && m.text.includes("?invite=1#"));
    return message!.text.match(/\?invite=1#([A-Za-z0-9_-]{43})/)![1]!;
  };

  const authCall = (path: string, body: unknown, cookie?: string) =>
    auth.handler(
      new Request(`http://localhost:3060/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3060",
          "x-forwarded-for": `10.1.0.${++ip}`,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  const invite = (token: string) => `evotv_invite=${token}`;
  const signUp = (email: string, cookie?: string) =>
    authCall("/sign-up/email", { email, password: PASSWORD, name: "rit" }, cookie);
  const signIn = (email: string, cookie?: string) =>
    authCall("/sign-in/email", { email, password: PASSWORD }, cookie);

  const google = (email: string, cookie?: string) => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const data = `${enc({ alg: "RS256", kid: "rit" })}.${enc({
      iss: "https://accounts.google.com",
      aud: "rit-client",
      sub: `rit_g_${email}`,
      email,
      email_verified: true,
      name: "rit",
      iat: now,
      exp: now + 600,
    })}`;
    const token = `${data}.${createSign("RSA-SHA256").update(data).sign(key.privateKey, "base64url")}`;
    return authCall("/sign-in/social", { provider: "google", idToken: { token } }, cookie);
  };

  /** Enter the six digit code sign-up mailed to this address. */
  const enterCode = (email: string) => {
    const message = mail.sent.filter((m) => m.to === email && /\b\d{6}\b/.test(m.text)).at(-1)!;
    return authCall("/email-otp/verify-email", { email, otp: message.text.match(/\b\d{6}\b/)![0] });
  };
  const confirm = (email: string) =>
    db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.email, email));
  const account = async (email: string) =>
    (await db.select().from(schema.user).where(eq(schema.user.email, email)))[0];
  const roleOf = async (email: string) => (await account(email))?.role;
  const invitations = (email: string) =>
    db.select().from(schema.roleInvitations).where(eq(schema.roleInvitations.email, email));

  beforeAll(async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("https://www.googleapis.com/oauth2/v3/certs")) {
        const jwk = { ...key.publicKey.export({ format: "jwk" }), kid: "rit", alg: "RS256" };
        return Response.json({ keys: [jwk] });
      }
      return realFetch(input, init);
    }) as typeof fetch;

    ({ eq } = await import("drizzle-orm"));
    ({ db, schema } = await import("@/lib/db"));
    ({ auth } = await import("@/lib/auth"));
    promote = await import("@/app/api/admin/users/promote/route");
    one = await import("@/app/api/admin/role-invitations/[id]/route");
    resend = await import("@/app/api/admin/role-invitations/[id]/resend/route");
    open = await import("@/app/api/account/invitation/route");
    roster = await import("@/app/api/admin/users/route");
    bulk = await import("@/app/api/admin/users/bulk/route");
    who.id = ADMIN;
    const t = new Date();
    await db.insert(schema.user).values({ id: ADMIN, name: ADMIN, email: at("boss"), role: "admin", createdAt: t, updatedAt: t });
    await db.insert(schema.user).values({ id: SECOND, name: SECOND, email: at("second"), role: "admin", createdAt: t, updatedAt: t });
    // The first import of the app is slow when the whole suite runs at once.
  }, 60_000);

  afterAll(async () => {
    globalThis.fetch = realFetch;
    const { like, or } = await import("drizzle-orm");
    const mark = `%${STAMP}%`;
    await db.delete(schema.auditLog).where(or(eq(schema.auditLog.actorId, ADMIN), eq(schema.auditLog.actorId, SECOND), like(schema.auditLog.targetId, mark)));
    await db.delete(schema.roleInvitations).where(like(schema.roleInvitations.email, mark));
    await db.delete(schema.user).where(like(schema.user.email, mark));
  });

  it("invites an address with no account, stores only a hash and never answers with the token", async () => {
    const email = at("new");
    const { status, json } = await grant(email.toUpperCase(), "moderator");
    expect(status).toBe(200);
    expect(json).toMatchObject({ outcome: "invited", email, role: "moderator", emailed: true });
    const token = tokenFor(email);
    expect(JSON.stringify(json)).not.toContain(token);
    const [row] = await invitations(email);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(mail.sent.at(-1)!.subject).toBe("You are invited to EVO TV as Moderator");
    expect(await account(email)).toBeUndefined();
  });

  it("gives the role to a sign-up that carries the link, and fixes the session cookie", async () => {
    const email = at("new");
    const res = await signUp(email, invite(tokenFor(email)));
    expect(res.status).toBe(200);
    expect(await roleOf(email)).toBe("moderator");
    // No session until the code is entered; that one has to say the new role.
    const verified = await enterCode(email);
    expect(verified.status).toBe(200);
    // As a browser keeps them: the last value set for a name wins.
    const jar = new Map(verified.headers.getSetCookie().map((c) => c.split(";")[0]!.split(/=([^]*)/) as [string, string]));
    const cookie = [...jar].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ");
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect((session!.user as { role?: string }).role).toBe("moderator");
    const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, (await account(email))!.id));
    const accept = rows.find((r) => r.action === "role_invitation.accept")!;
    expect(accept.actorId).toBe(ADMIN);
    expect(accept.before).toMatchObject({ role: "user" });
    expect(accept.after).toMatchObject({ role: "moderator" });
  });

  it("does not give it to an unverified sign-up on the same address without the link", async () => {
    const email = at("squat");
    await grant(email, "admin");
    expect((await signUp(email)).status).toBe(200);
    expect((await signIn(email)).status).toBe(403);
    expect(await roleOf(email)).toBe("user");
    expect((await invitations(email))[0]!.acceptedAt).toBeNull();
  });

  it("gives a squatted account's role to the real owner on Google, after the squatter's password is gone", async () => {
    const email = at("squat");
    const token = tokenFor(email);
    expect((await google(email, invite(token))).status).toBe(200);
    expect((await account(email))!.emailVerified).toBe(true);
    expect((await signIn(email)).status).toBe(401);
    expect(await roleOf(email)).toBe("admin");
  });

  it("gives it to whoever enters the sign-up code, with no link: the code proves the inbox", async () => {
    const email = at("bycode");
    await grant(email, "moderator");
    expect((await signUp(email)).status).toBe(200);
    expect(await roleOf(email)).toBe("user");
    expect((await enterCode(email)).status).toBe(200);
    expect(await roleOf(email)).toBe("moderator");
    expect((await invitations(email))[0]!.acceptedAt).not.toBeNull();
  });

  it("gives it to a Google sign-up with no link", async () => {
    const email = at("google");
    await grant(email, "programmer");
    expect((await google(email)).status).toBe(200);
    expect(await roleOf(email)).toBe("programmer");
  });

  it("does nothing once expired or revoked, and says so to the link", async () => {
    const gone = at("expired");
    await grant(gone, "moderator");
    const expired = tokenFor(gone);
    await db.update(schema.roleInvitations).set({ expiresAt: new Date(Date.now() - 1000).toISOString() }).where(eq(schema.roleInvitations.email, gone));
    await signUp(gone, invite(expired));
    expect(await roleOf(gone)).toBe("user");

    const off = at("revoked");
    const made = await grant(off, "moderator");
    const revoked = tokenFor(off);
    const del = await one.DELETE(send("DELETE", "/x"), { params: Promise.resolve({ id: made.json.invitation.id }) });
    expect(del.status).toBe(200);
    await google(off, invite(revoked));
    expect(await roleOf(off)).toBe("user");

    const ask = async (token: string) => {
      const res = await open.POST(send("POST", "/api/account/invitation", { token }, { "x-forwarded-for": `10.2.0.${++ip}` }));
      return [res.status, (await res.json()).code, res.headers.get("set-cookie")];
    };
    expect(await ask(expired)).toEqual([410, "INVITE_EXPIRED", null]);
    expect(await ask(revoked)).toEqual([404, "INVITE_INVALID", null]);
    expect(await ask("nonsense")).toEqual([422, "INVITE_INVALID", null]);
  });

  it("holds a good link in an http-only cookie", async () => {
    const email = at("cookie");
    await grant(email, "moderator");
    const res = await open.POST(send("POST", "/api/account/invitation", { token: tokenFor(email) }, { "x-forwarded-for": "10.3.0.1" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/evotv_invite=.*HttpOnly/i);
  });

  it("resends with a new link that replaces the old one", async () => {
    const email = at("again");
    const made = await grant(email, "moderator");
    const first = tokenFor(email);
    const res = await resend.POST(send("POST", "/x"), { params: Promise.resolve({ id: made.json.invitation.id }) });
    expect(res.status).toBe(200);
    expect(tokenFor(email)).not.toBe(first);
    await signUp(email, invite(first));
    expect(await roleOf(email)).toBe("user");
    await signIn(email, invite(tokenFor(email)));
    expect(await roleOf(email)).toBe("moderator");
  });

  it("never lowers a higher role, and an accepted link does nothing again", async () => {
    const email = at("higher");
    await grant(email, "moderator");
    const token = tokenFor(email);
    await signUp(email);
    await db.update(schema.user).set({ role: "finance_admin" }).where(eq(schema.user.email, email));
    await signIn(email, invite(token));
    expect(await roleOf(email)).toBe("finance_admin");
    expect((await invitations(email))[0]!.acceptedAt).not.toBeNull();

    await db.update(schema.user).set({ role: "user" }).where(eq(schema.user.email, email));
    await signIn(email, invite(token));
    expect(await roleOf(email)).toBe("user");
  });

  it("drops an invitation when the person behind it can no longer grant it", async () => {
    const email = at("demoted");
    await grant(email, "admin");
    await db.update(schema.user).set({ role: "moderator" }).where(eq(schema.user.id, ADMIN));
    await signUp(email, invite(tokenFor(email)));
    await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, ADMIN));
    expect(await roleOf(email)).toBe("user");
  });

  it("does not give it to an account whose own login is for another address", async () => {
    const attacker = at("changer");
    const victim = at("changed");
    const first = await google(attacker);
    const cookie = first.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await grant(victim, "admin");
    expect((await authCall("/change-email", { newEmail: victim }, cookie)).status).toBe(200);
    // The invited person is asked to confirm, and clicks.
    const link = mail.sent.filter((m) => m.to === victim).at(-1)!.text.match(/https?:\S+verify-email\S+/)![0];
    await auth.handler(new Request(link, { headers: { "x-forwarded-for": `10.4.0.${++ip}` } }));
    expect(await account(victim)).toBeDefined();
    expect(await roleOf(victim)).toBe("user");
    // Neither later sign-in by the first owner, nor by the invited address, gets it.
    await google(attacker);
    await google(victim, invite(tokenFor(victim)));
    expect(await roleOf(victim)).toBe("user");
    expect((await invitations(victim))[0]!.acceptedAt).toBeNull();
  });

  it("grants a confirmed account at once, emails it, and replaces a waiting invitation", async () => {
    const email = at("exists");
    await grant(email, "admin");
    await signUp(email);
    await confirm(email);
    const { json } = await grant(email, "moderator");
    expect(json).toMatchObject({ outcome: "granted", role: "moderator", emailed: true });
    expect(mail.sent.at(-1)).toMatchObject({ to: email, subject: "Your EVO TV role is now Moderator" });
    expect((await invitations(email))[0]!.revokedAt).not.toBeNull();
  });

  it("does not let an admin replace a head admin's waiting invitation", async () => {
    const email = at("senior");
    who.role = "head_admin";
    await grant(email, "head_admin");
    who.role = "admin";
    expect((await grant(email, "moderator")).status).toBe(403);
    const [row] = await invitations(email);
    expect(row).toMatchObject({ role: "head_admin", revokedAt: null });
  });

  describe("an account that has not confirmed its address", () => {
    // Its own admin, so these do not eat into the first one's mail limit.
    beforeAll(() => { who.id = SECOND; });
    afterAll(() => { who.id = ADMIN; });

    const openFor = async (email: string) =>
      (await invitations(email)).filter((r) => !r.acceptedAt && !r.revokedAt);

    it("is invited instead of granted, and gets the role only with proof", async () => {
      const email = at("unconfirmed");
      await signUp(email);
      const before = mail.sent.length;
      const { status, json } = await grant(email, "moderator");
      expect(status).toBe(200);
      expect(json).toMatchObject({ outcome: "invited", needsConfirmation: true, emailed: true });
      expect(await roleOf(email)).toBe("user");
      expect(mail.sent.length).toBe(before + 1);
      // Whoever holds the password but not the inbox gets nothing.
      await signIn(email);
      expect(await roleOf(email)).toBe("user");
      await signIn(email, invite(tokenFor(email)));
      expect(await roleOf(email)).toBe("moderator");
    });

    it("holds at the roster and bulk doors too, but loses a role at once", async () => {
      const email = at("doors");
      await signUp(email);
      const { id } = (await account(email))!;
      const patched = await roster.PATCH(send("PATCH", "/api/admin/users", { userId: id, role: "moderator" }));
      expect(await patched.json()).toMatchObject({ outcome: "invited", role: "user" });
      const many = await bulk.POST(send("POST", "/api/admin/users/bulk", { userIds: [id], role: "programmer" }));
      expect(await many.json()).toMatchObject({ updatedCount: 0, invitedCount: 1 });
      expect(await roleOf(email)).toBe("user");
      expect(await openFor(email)).toHaveLength(1);

      await db.update(schema.user).set({ role: "moderator" }).where(eq(schema.user.id, id));
      expect((await grant(email, "user")).json).toMatchObject({ outcome: "granted" });
      expect(await roleOf(email)).toBe("user");
    });

    it("tells the person what the role lets them do, in words meant for them", async () => {
      const { roleInfo } = await import("@/lib/auth/role-catalog");
      const fresh = at("words");
      await grant(fresh, "support_admin");
      const have = at("words2");
      await signUp(have);
      await confirm(have);
      await grant(have, "support_admin");
      const role = roleInfo("support_admin")!;
      for (const email of [fresh, have]) {
        const sent = mail.sent.filter((m) => m.to === email).at(-1)!;
        expect(sent.text).toContain(role.recipient);
        expect(sent.text).not.toContain(role.summary);
      }
    });

    it("answers two invitations at once without a 500 and leaves one open", async () => {
      const route = at("twin");
      const answers = await Promise.all([grant(route, "moderator"), grant(route, "moderator")]);
      expect(answers.map((a) => [a.status, a.json.outcome])).toEqual([[200, "invited"], [200, "invited"]]);
      expect(await openFor(route)).toHaveLength(1);

      // Straight at the model, on a warm pool, so both reach the insert together.
      const { createInvitation } = await import("@/lib/auth/role-grants");
      const actor = { id: SECOND, role: "admin" as const };
      await Promise.all(Array.from({ length: 6 }, () => account(route)));
      for (const [name, roles] of [["same", ["moderator", "moderator"]], ["clash", ["moderator", "programmer"]]] as const) {
        const email = at(name);
        const before = mail.sent.length;
        const made = await Promise.all(roles.map((role) => createInvitation({ email, role, actor })));
        expect(made.map((m) => m.ok)).toEqual([true, true]);
        const open = await openFor(email);
        expect(open).toHaveLength(1);
        if (name === "same") {
          const ids = made.map((m) => (m.ok ? m.invitation.id : ""));
          expect(ids).toEqual([open[0]!.id, open[0]!.id]);
          expect(mail.sent.length).toBe(before + 1);
        }
      }
    });

    it("applies with the link when sign-in waits for a confirmed address", async () => {
      const fresh = at("coded");
      await grant(fresh, "moderator");
      const made = await signUp(fresh, invite(tokenFor(fresh)));
      expect((await made.json()).token).toBeNull();
      expect(await roleOf(fresh)).toBe("moderator");

      const older = at("codedold");
      await signUp(older);
      await grant(older, "moderator");
      await signIn(older);
      expect(await roleOf(older)).toBe("user");
      expect((await signIn(older, invite(tokenFor(older)))).status).toBe(403);
      expect(await roleOf(older)).toBe("moderator");
    });
  });

  it("refuses a role the admin cannot grant and limits how much mail one admin sends", async () => {
    expect((await grant(at("head"), "head_admin")).status).toBe(403);
    let last = 200;
    for (let i = 0; i < 25 && last === 200; i++) last = (await grant(at(`flood${i}`), "moderator")).status;
    expect(last).toBe(429);
  });
});
