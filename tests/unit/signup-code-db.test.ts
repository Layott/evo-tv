import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Database-backed checks of the sign-up code: an email and password account
 * cannot be used until its code is entered. Runs only when
 * AUTH_TEST_DATABASE_URL points at a Postgres whose tables exist. The mail
 * sender is replaced, so codes are read here and nothing is ever sent.
 *
 *   AUTH_TEST_DATABASE_URL=postgresql://...@localhost:55432/evotv pnpm test
 */
const URL_ = process.env.AUTH_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) {
  process.env.DATABASE_URL = URL_;
  process.env.GOOGLE_CLIENT_ID = "test-client";
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  process.env.BETTER_AUTH_URL = "http://localhost:3071";
  delete process.env.REDIS_URL;
}

const mail = vi.hoisted(() => [] as { to: string; subject: string; text?: string }[]);
vi.mock("@/lib/email/send", () => ({
  sendEmail: async (m: { to: string; subject: string; text?: string }) => {
    mail.push(m);
  },
}));
vi.mock("@/lib/bot-check", () => ({
  BOT_CHECK_HEADER: "x-bot-check",
  BOT_CHECK_MESSAGES: {},
  verifyBotCheck: async () => ({ ok: true }),
}));

const BASE = "http://localhost:3071";
const RUN = `${process.pid}-${Date.now()}`;
const PASSWORD = "longenough1";

run("sign-up code (database)", () => {
  let auth: typeof import("@/lib/auth").auth;
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let orm: typeof import("drizzle-orm");
  let n = 0;

  beforeAll(async () => {
    ({ auth } = await import("@/lib/auth"));
    ({ db, schema } = await import("@/lib/db"));
    orm = await import("drizzle-orm");
  });

  afterAll(async () => {
    await db.delete(schema.user).where(orm.like(schema.user.email, `%-${RUN}@example.test`));
    await db
      .delete(schema.verification)
      .where(orm.like(schema.verification.identifier, `%-${RUN}@example.test`));
  });

  const address = (name: string) => `${name}-${RUN}@example.test`;

  function post(path: string, body: unknown) {
    n += 1;
    return auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          // One address per request so the limiter never decides a test.
          "x-forwarded-for": `10.2.${Math.floor(n / 250)}.${n % 250}`,
        },
        body: JSON.stringify(body),
      }),
    );
  }

  const signUp = (email: string) =>
    post("/sign-up/email", { email, password: PASSWORD, name: "tester" });
  const signIn = (email: string) => post("/sign-in/email", { email, password: PASSWORD });
  const verify = (email: string, otp: string) => post("/email-otp/verify-email", { email, otp });

  const codesFor = (email: string) =>
    mail.filter((m) => m.to === email).map((m) => /\b\d{6}\b/.exec(m.text ?? "")![0]);
  const lastCode = (email: string) => codesFor(email).at(-1)!;
  const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

  async function userOf(email: string) {
    const [row] = await db.select().from(schema.user).where(orm.eq(schema.user.email, email));
    return row;
  }

  async function sessionsOf(email: string) {
    const user = await userOf(email);
    if (!user) return 0;
    const rows = await db
      .select({ id: schema.session.id })
      .from(schema.session)
      .where(orm.eq(schema.session.userId, user.id));
    return rows.length;
  }

  const age = (email: string, set: { createdAt?: Date; expiresAt?: Date }) =>
    db
      .update(schema.verification)
      .set(set)
      .where(orm.eq(schema.verification.identifier, `email-verification-otp-${email}`));

  it("gives no session on sign-up, and sends one code with none in the subject", async () => {
    const email = address("new");
    const res = await signUp(email);
    expect(res.status).toBe(200);
    expect((await res.json()).token).toBeNull();
    expect(res.headers.getSetCookie().join()).not.toContain("session_token=");
    expect(await sessionsOf(email)).toBe(0);
    expect(codesFor(email)).toHaveLength(1);
    expect(mail.find((m) => m.to === email)!.subject).not.toMatch(/\d{6}/);
  });

  it("refuses sign-in until verified, sending a new code after the cooldown", async () => {
    const email = address("early");
    await signUp(email);

    const res = await signIn(email);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("EMAIL_NOT_VERIFIED");
    expect(await sessionsOf(email)).toBe(0);
    expect(codesFor(email)).toHaveLength(1);

    await age(email, { createdAt: new Date(Date.now() - 31_000) });
    expect((await signIn(email)).status).toBe(403);
    expect(codesFor(email)).toHaveLength(2);
  });

  it("sends nothing to somebody who does not know the password", async () => {
    const email = address("guess");
    await signUp(email);
    await age(email, { createdAt: new Date(Date.now() - 31_000) });
    const res = await post("/sign-in/email", { email, password: "not-the-password" });
    expect(res.status).toBe(401);
    expect(codesFor(email)).toHaveLength(1);
  });

  it("signs in on the right code, and the password works from then on", async () => {
    const email = address("right");
    await signUp(email);
    const res = await verify(email, lastCode(email));
    expect(res.status).toBe(200);
    const { token } = await res.json();
    expect(token).toBeTruthy();
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${token}` }),
    });
    expect(session?.user.emailVerified).toBe(true);
    expect((await signIn(email)).status).toBe(200);
  });

  it("locks a code after five wrong tries, until a new one is sent", async () => {
    const email = address("locked");
    await signUp(email);
    const code = lastCode(email);
    for (let i = 0; i < 5; i++) {
      expect((await (await verify(email, wrong(code))).json()).code).toBe("INVALID_OTP");
    }
    const res = await verify(email, code);
    expect((await res.json()).code).toBe("TOO_MANY_ATTEMPTS");
    expect(await sessionsOf(email)).toBe(0);

    await post("/email-otp/send-verification-otp", { email, type: "email-verification" });
    expect((await verify(email, lastCode(email))).status).toBe(200);
  });

  it("refuses an expired code", async () => {
    const email = address("late");
    await signUp(email);
    await age(email, { expiresAt: new Date(Date.now() - 1000) });
    const res = await verify(email, lastCode(email));
    expect((await res.json()).code).toBe("OTP_EXPIRED");
    expect(await sessionsOf(email)).toBe(0);
  });

  it("refuses a second sign-up on a taken address and mails it nothing", async () => {
    const email = address("taken");
    await signUp(email);
    const res = await signUp(email);
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL");
    expect(codesFor(email)).toHaveLength(1);
  });

  it("email-code sign-in proves the inbox and the unproven password dies", async () => {
    const email = address("squat");
    await signUp(email);
    await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const res = await post("/sign-in/email-otp", { email, otp: lastCode(email) });
    expect(res.status).toBe(200);
    expect((await userOf(email))!.emailVerified).toBe(true);
    expect((await signIn(email)).status).toBe(401);
  });

  it("still cannot create an account by email-code sign-in", async () => {
    const email = address("nobody");
    await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
    const res = await post("/sign-in/email-otp", { email, otp: "123456" });
    expect(res.status).toBe(400);
    expect(await userOf(email)).toBeUndefined();
  });

  it("saves the country with the account, and keeps the code unreadable", async () => {
    const email = address("country");
    await post("/sign-up/email", { email, password: PASSWORD, name: "tester", country: "GH" });
    const [profile] = await db
      .select()
      .from(schema.profiles)
      .where(orm.eq(schema.profiles.userId, (await userOf(email))!.id));
    expect(profile?.country).toBe("GH");
    const [stored] = await db
      .select()
      .from(schema.verification)
      .where(orm.eq(schema.verification.identifier, `email-verification-otp-${email}`));
    expect(stored!.value).not.toContain(lastCode(email));
  });

  it("sends one code per address every 30 seconds", async () => {
    const email = address("cooldown");
    await signUp(email);
    const again = () =>
      post("/email-otp/send-verification-otp", { email, type: "email-verification" });
    const res = await again();
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("CODE_JUST_SENT");
    await age(email, { createdAt: new Date(Date.now() - 31_000) });
    expect((await again()).status).toBe(200);
    expect(codesFor(email)).toHaveLength(2);
  });

  it("offers no way to send a verification link", async () => {
    const email = address("link");
    await signUp(email);
    const res = await post("/send-verification-email", { email });
    expect(res.status).toBe(404);
    expect(codesFor(email)).toHaveLength(1);
  });

  it("revokes the other sessions when the password is reset", async () => {
    const email = address("reset");
    await signUp(email);
    await verify(email, lastCode(email));
    expect(await sessionsOf(email)).toBe(1);
    await post("/email-otp/send-verification-otp", { email, type: "forget-password" });
    const res = await post("/email-otp/reset-password", {
      email,
      otp: lastCode(email),
      password: "another-long-one",
    });
    expect(res.status).toBe(200);
    expect(await sessionsOf(email)).toBe(0);
  });

  async function google(email: string) {
    const ctx = await auth.$context;
    const provider = ctx.socialProviders.find((p) => p.id === "google")!;
    Object.assign(provider, { idToken: { verify: async () => true } });
    vi.spyOn(provider, "getUserInfo").mockImplementation((async () => ({
      user: { id: `g-${email}`, email, name: "G", emailVerified: true },
      data: { sub: `g-${email}` },
    })) as never);
    return post("/sign-in/social", { provider: "google", idToken: { token: "t" } });
  }

  it("drops a password nobody proved when Google takes the account", async () => {
    const email = address("hijack");
    await signUp(email);
    expect((await google(email)).status).toBe(200);
    expect((await userOf(email))!.emailVerified).toBe(true);
    expect((await signIn(email)).status).toBe(401);
  });

  it("keeps a proven password when Google is added", async () => {
    const email = address("proven");
    await signUp(email);
    await verify(email, lastCode(email));
    expect((await google(email)).status).toBe(200);
    expect((await signIn(email)).status).toBe(200);
  });

  it("leaves Google alone: verified, signed in, no code", async () => {
    const email = address("google");
    const ctx = await auth.$context;
    const provider = ctx.socialProviders.find((p) => p.id === "google")!;
    Object.assign(provider, { idToken: { verify: async () => true } });
    vi.spyOn(provider, "getUserInfo").mockImplementation((async () => ({
      user: { id: `g-${RUN}`, email, name: "G", emailVerified: true },
      data: { sub: `g-${RUN}` },
    })) as never);
    const res = await post("/sign-in/social", { provider: "google", idToken: { token: "t" } });
    expect(res.status).toBe(200);
    expect(await sessionsOf(email)).toBe(1);
    expect(codesFor(email)).toHaveLength(0);
  });
});
