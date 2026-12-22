import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Database-backed checks of what a social sign-in does to an account that was
 * registered with a password and never proved its address. Runs only when
 * AUTH_TEST_DATABASE_URL points at a throwaway Postgres whose tables exist
 * (`drizzle-kit push`). No real Google: the provider's two network calls are
 * stubbed and everything else is the real Better Auth path.
 *
 *   AUTH_TEST_DATABASE_URL=postgresql://...@localhost:55432/link_fix_test pnpm test
 */
const URL_ = process.env.AUTH_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) {
  process.env.DATABASE_URL = URL_;
  process.env.GOOGLE_CLIENT_ID = "test-client";
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  process.env.BETTER_AUTH_URL = "http://localhost:3070";
  delete process.env.REDIS_URL;
}

/** Every mail the run would have sent. Nothing leaves the process. */
const mails = vi.hoisted(() => [] as { to: string; text?: string; html?: string }[]);
vi.mock("@/lib/email/send", () => ({
  sendEmail: async (mail: { to: string; text?: string; html?: string }) => {
    mails.push(mail);
  },
}));

vi.mock("@/lib/bot-check", () => ({
  BOT_CHECK_HEADER: "x-bot-check",
  BOT_CHECK_MESSAGES: {},
  verifyBotCheck: async () => ({ ok: true }),
}));

const BASE = "http://localhost:3070";
const RUN = `${process.pid}-${Date.now()}`;

run("an inbox proof and unverified password accounts (database)", () => {
  let auth: typeof import("@/lib/auth").auth;
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let eq: typeof import("drizzle-orm").eq;
  let n = 0;

  /** Who "Google" says is signing in on the next call. */
  let google = { id: "", email: "" };

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
    ({ db, schema } = await import("@/lib/db"));
    ({ eq } = await import("drizzle-orm"));
    const ctx = await auth.$context;
    const provider = ctx.socialProviders.find((p) => p.id === "google")!;
    Object.assign(provider, { idToken: { verify: async () => true } });
    vi.spyOn(provider, "validateAuthorizationCode").mockImplementation(async () => ({ accessToken: "at" }));
    vi.spyOn(provider, "getUserInfo").mockImplementation((async () => ({
      user: { id: google.id, email: google.email, name: "Real Owner", emailVerified: true },
      data: { sub: google.id },
    })) as never);
  });

  afterAll(() => vi.restoreAllMocks());

  function post(path: string, body: unknown, cookie?: string) {
    n += 1;
    return auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          // One address per request so the limiter never decides a test.
          "x-forwarded-for": `10.1.${Math.floor(n / 250)}.${n % 250}`,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  }

  const cookiesOf = (res: Response) =>
    res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");

  /**
   * An unverified password account that holds a session: what sign-up made
   * before it asked for a code, and what production still has. Today's sign-up
   * gives no session, so it is signed in while marked verified and then marked
   * unverified again.
   */
  async function register(label: string) {
    const email = `${label}-${RUN}@example.test`;
    const res = await post("/sign-up/email", { email, password: "first-password-1", name: label });
    expect(res.status).toBe(200);
    const [user] = await db.select().from(schema.user).where(eq(schema.user.email, email));
    await setVerified(user!.id, true);
    const signedIn = await post("/sign-in/email", { email, password: "first-password-1" });
    expect(signedIn.status).toBe(200);
    await setVerified(user!.id, false);
    const token = cookiesOf(signedIn)
      .split("; ")
      .find((c) => c.startsWith("evotv.session_token="))!;
    const fresh = await auth.handler(
      new Request(`${BASE}/api/auth/get-session`, { headers: { cookie: token } }),
    );
    google = { id: `g-${label}-${RUN}`, email };
    return { email, userId: user!.id, cookie: `${token}; ${cookiesOf(fresh)}` };
  }

  const setVerified = (userId: string, emailVerified: boolean) =>
    db.update(schema.user).set({ emailVerified }).where(eq(schema.user.id, userId));

  /** 200 signed in, 403 right password on an unverified account, 401 refused. */
  const passwordSignIn = async (email: string) =>
    (await post("/sign-in/email", { email, password: "first-password-1" })).status;

  const sessionsOf = (userId: string) =>
    db.select().from(schema.session).where(eq(schema.session.userId, userId));

  const userRow = async (userId: string) =>
    (await db.select().from(schema.user).where(eq(schema.user.id, userId)))[0]!;

  /** Google through the redirect flow the website uses. */
  async function googleRedirect() {
    const start = await post("/sign-in/social", { provider: "google", callbackURL: "/" });
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get("state")!;
    return auth.handler(
      new Request(`${BASE}/api/auth/callback/google?code=c&state=${state}`, {
        headers: { cookie: cookiesOf(start) },
      }),
    );
  }

  /** Google through the id token flow a native client uses. */
  const googleIdToken = () =>
    post("/sign-in/social", { provider: "google", idToken: { token: "t" } });

  for (const [flow, signIn] of [
    ["redirect", googleRedirect],
    ["id token", googleIdToken],
  ] as const) {
    it(`${flow}: the earlier password and sessions die when Google proves the inbox`, async () => {
      const who = await register(`squat-${flow.replace(" ", "")}`);
      expect((await userRow(who.userId)).emailVerified).toBe(false);
      const before = await sessionsOf(who.userId);
      expect(before.length).toBeGreaterThan(0);
      await db.insert(schema.expoPushTokens).values({
        token: `ExponentPushToken[${flow}-${RUN}]`,
        userId: who.userId,
        platform: "android",
        createdAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      });

      const res = await signIn();
      expect(res.status).toBeLessThan(400);

      expect(await passwordSignIn(who.email)).toBe(401);
      const after = await sessionsOf(who.userId);
      expect(after).toHaveLength(1);
      expect(before.map((s) => s.id)).not.toContain(after[0]!.id);
      expect((await userRow(who.userId)).emailVerified).toBe(true);
      const accounts = await db.select().from(schema.account).where(eq(schema.account.userId, who.userId));
      expect(accounts.map((a) => a.providerId)).toEqual(["google"]);
      const tokens = await db
        .select()
        .from(schema.expoPushTokens)
        .where(eq(schema.expoPushTokens.userId, who.userId));
      expect(tokens).toHaveLength(0);
      const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, who.userId));
      expect(audit.map((a) => a.action)).toContain("auth.unverified_account_claimed");
    });
  }

  it("a verified account keeps its password when Google is linked", async () => {
    const who = await register("verified");
    await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, who.userId));
    expect((await googleRedirect()).status).toBeLessThan(400);
    expect(await passwordSignIn(who.email)).toBe(200);
  });

  it("linking Google from a signed-in session keeps the password", async () => {
    const who = await register("explicit");
    const start = await post("/link-social", { provider: "google", callbackURL: "/" }, who.cookie);
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get("state")!;
    const res = await auth.handler(
      new Request(`${BASE}/api/auth/callback/google?code=c&state=${state}`, {
        headers: { cookie: `${who.cookie}; ${cookiesOf(start)}` },
      }),
    );
    expect(res.status).toBe(302);
    const accounts = await db.select().from(schema.account).where(eq(schema.account.userId, who.userId));
    expect(accounts.map((a) => a.providerId).sort()).toEqual(["credential", "google"]);
    expect(await passwordSignIn(who.email)).toBe(403);
  });

  /** The newest six digit code mailed to this address. */
  const codeFor = (email: string) =>
    [...mails].reverse().find((m) => m.to === email)!.text!.match(/\b\d{6}\b/)![0];

  async function codeSignIn(email: string) {
    expect((await post("/email-otp/send-verification-otp", { email, type: "sign-in" })).status).toBe(200);
    return post("/sign-in/email-otp", { email, otp: codeFor(email) });
  }

  const addPushToken = (userId: string, label: string) =>
    db.insert(schema.expoPushTokens).values({
      token: `ExponentPushToken[${label}-${RUN}]`,
      userId,
      platform: "android",
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    });

  const pushTokensOf = (userId: string) =>
    db.select().from(schema.expoPushTokens).where(eq(schema.expoPushTokens.userId, userId));

  const auditOf = async (userId: string) =>
    (await db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, userId))).filter(
      (a) => a.action === "auth.unverified_account_claimed",
    );

  const whoIs = async (cookie: string) => {
    const res = await auth.handler(new Request(`${BASE}/api/auth/get-session`, { headers: { cookie } }));
    return ((await res.json()) as { user?: { id: string } } | null)?.user?.id ?? null;
  };

  it("emailed code: the earlier password and sessions die when the code proves the inbox", async () => {
    const who = await register("squat-code");
    const before = await sessionsOf(who.userId);
    await addPushToken(who.userId, "code");

    expect((await codeSignIn(who.email)).status).toBe(200);

    expect(await passwordSignIn(who.email)).toBe(401);
    const after = await sessionsOf(who.userId);
    expect(after).toHaveLength(1);
    expect(before.map((s) => s.id)).not.toContain(after[0]!.id);
    expect((await userRow(who.userId)).emailVerified).toBe(true);
    expect(await pushTokensOf(who.userId)).toHaveLength(0);
    const [audit] = await auditOf(who.userId);
    expect(audit!.before).toMatchObject({ emailVerified: false, emailLogin: true });
    expect(audit!.after).toMatchObject({ emailVerified: true, emailLogin: false });
  });

  it("emailed code: a wrong code changes nothing, and a verified account keeps its password", async () => {
    const who = await register("code-wrong");
    await post("/email-otp/send-verification-otp", { email: who.email, type: "sign-in" });
    const wrong = codeFor(who.email) === "000000" ? "111111" : "000000";
    expect((await post("/sign-in/email-otp", { email: who.email, otp: wrong })).status).toBe(400);
    expect(await passwordSignIn(who.email)).toBe(403);

    await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.id, who.userId));
    expect((await codeSignIn(who.email)).status).toBe(200);
    expect(await passwordSignIn(who.email)).toBe(200);
  });

  it("verifying your own address by code after signing up keeps your password", async () => {
    const who = await register("own-code");
    const res = await post("/email-otp/verify-email", { email: who.email, otp: codeFor(who.email) }, who.cookie);
    expect(res.status).toBe(200);
    expect((await userRow(who.userId)).emailVerified).toBe(true);
    // Entering the code signs in afresh, and one account holds one device.
    expect(await whoIs(cookiesOf(res))).toBe(who.userId);
    expect(await passwordSignIn(who.email)).toBe(200);
  });

  it("the earlier cached session cookie stops working at once, not after the cache runs out", async () => {
    const who = await register("cached");
    expect(who.cookie).toContain("evotv.session_data");
    expect(await whoIs(who.cookie)).toBe(who.userId);
    expect((await googleRedirect()).status).toBeLessThan(400);
    expect(await whoIs(who.cookie)).toBeNull();
  });

  /** The link an unverified account is mailed when it asks to move to another address. */
  async function askToMove(cookie: string, to: string) {
    expect((await post("/change-email", { newEmail: to }, cookie)).status).toBe(200);
    const mail = [...mails].reverse().find((m) => m.to === to)!;
    const link = /https?:\/\/[^\s"<]+verify-email\?token=[^\s"<&]+/;
    const url = `${mail.text} ${mail.html}`.match(link)![0];
    return new URL(url).searchParams.get("token")!;
  }

  const follow = (token: string, cookie?: string) =>
    auth.handler(
      new Request(`${BASE}/api/auth/verify-email?token=${token}`, cookie ? { headers: { cookie } } : {}),
    );

  for (const [how, claim] of [
    ["Google", () => googleRedirect()],
    ["an emailed code", (email: string) => codeSignIn(email)],
  ] as const) {
    it(`a change-of-address link asked for before the claim by ${how} cannot take the account`, async () => {
      const who = await register(`mover-${how.length}`);
      const theirs = `attacker-${how.length}-${RUN}@example.test`;
      const token = await askToMove(who.cookie, theirs);
      expect((await claim(who.email)).status).toBeLessThan(400);

      const res = await follow(token);

      expect(res.status).toBe(401);
      expect((await userRow(who.userId)).email).toBe(who.email);
      expect(await sessionsOf(who.userId)).toHaveLength(1);
    });
  }

  it("a change-of-address link still works for an account nobody has claimed", async () => {
    const who = await register("typo");
    const to = `typo-fixed-${RUN}@example.test`;
    expect((await follow(await askToMove(who.cookie, to))).status).toBeLessThan(400);
    expect((await userRow(who.userId)).email).toBe(to);
  });

  it("password reset by code: whoever registered first is signed out", async () => {
    const who = await register("reset");
    await addPushToken(who.userId, "reset");
    await post("/email-otp/request-password-reset", { email: who.email });

    const res = await post("/email-otp/reset-password", {
      email: who.email,
      otp: codeFor(who.email),
      password: "owners-password-2",
    });

    expect(res.status).toBe(200);
    expect(await sessionsOf(who.userId)).toHaveLength(0);
    expect(await pushTokensOf(who.userId)).toHaveLength(0);
    expect(await whoIs(who.cookie)).toBeNull();
    expect(await passwordSignIn(who.email)).toBe(401);
    expect((await post("/sign-in/email", { email: who.email, password: "owners-password-2" })).status).toBe(200);
  });

  it("a first-time Google user is left as Better Auth made them", async () => {
    google = { id: `g-new-${RUN}`, email: `new-${RUN}@example.test` };
    expect((await googleRedirect()).status).toBeLessThan(400);
    const [user] = await db.select().from(schema.user).where(eq(schema.user.email, google.email));
    expect(await sessionsOf(user!.id)).toHaveLength(1);
  });
});
