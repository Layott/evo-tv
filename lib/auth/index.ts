import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { db } from "@/lib/db";
import * as schema from "@/db/schema";
import { isAccountBlocked } from "@/lib/sanctions";
import { requireBotCheck } from "./bot-check-hook";
import { BOT_CHECK_HEADER } from "@/lib/bot-check";
import {
  CODE_ATTEMPTS,
  CODE_LIFETIME_SEC,
  codeAfter,
  codeBefore,
  signupCountry,
} from "./email-code";
import { applyInvitationAfter } from "./invitation-hook";
import { sendEmail } from "@/lib/email/send";
import { changeEmailRequested, signupCodeEmail, verifyEmail } from "@/lib/email/messages";
import { renderOtpEmail } from "@/lib/email/templates";
import { SESSION_MAX_AGE_SEC, SESSION_UPDATE_AGE_SEC } from "./idle";
import {
  claimOnEmailCode,
  claimOnPasswordReset,
  claimOnSocialLink,
  isFromBeforeClaim,
  sessionCacheVersion,
} from "./account-claim";

/**
 * Origins allowed to drive auth from a browser.
 *
 * Better-Auth defaults trustedOrigins to [baseURL] and rejects state-changing
 * requests whose Origin header does not match. On Vercel the app and the API
 * shared one origin so that was invisible; splitting them into app.evotv.co
 * and api.evotv.co makes every browser sign-in cross-origin, and the default
 * would reject all of them.
 *
 * Same variable proxy.ts uses for CORS, deliberately: the browser's preflight
 * and Better-Auth's origin check have to agree, and two lists would drift.
 *
 * `*` now works, outside production. proxy.ts has always read the wildcard as
 * "reflect whatever origin asked", so CORS passed and then Better-Auth answered
 * 403 on the sign-in itself, which reads as a wrong password. The cause was
 * this list filtering `*` out, leaving the array empty, which fell back to
 * Better-Auth's [baseURL] default - the one value guaranteed not to be the
 * origin the wildcard was set for. Better-Auth 1.6 matches `*` as a host glob,
 * so passing it through makes both sides agree.
 *
 * It is refused when NODE_ENV is production, and that is not a style choice.
 * trustedOrigins is also the allowlist for OAuth callbackURL and redirect
 * targets, so a wildcard there turns every sign-in link into an open redirect:
 * ?callbackURL=https://attacker.example would be honoured, handing over the
 * session token in the URL. Development gets the convenience; production gets
 * an explicit list or nothing.
 *
 * Left unset the array is empty and Better-Auth keeps its [baseURL] default,
 * which is correct for a single-origin deployment.
 */
const IS_PROD = process.env.NODE_ENV === "production";

const TRUSTED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => {
    if (s.length === 0) return false;
    if (s === "*" && IS_PROD) {
      console.error(
        "[auth] ALLOWED_ORIGINS contains '*', which is ignored in production " +
          "because it would allow arbitrary OAuth redirect targets. List the " +
          "origins explicitly, e.g. ALLOWED_ORIGINS=https://evotv.co,https://www.evotv.co",
      );
      return false;
    }
    return true;
  });

/**
 * The API's own origin: where Better Auth lives and where Google returns a
 * signed-in user. Production sets BETTER_AUTH_URL (https://api.evotv.co); the
 * fallback is local development. Anything that builds an auth URL imports this
 * rather than reading the variable with a fallback of its own.
 */
export const AUTH_BASE_URL = (process.env.BETTER_AUTH_URL ?? "http://localhost:3060").replace(/\/+$/, "");

/** A fresh code for somebody whose sign-in was just refused (see email-code.ts). */
async function sendSignupCode(email: string): Promise<void> {
  await auth.api.sendVerificationOTP({ body: { email, type: "email-verification" } });
}

/** Profiles are written by their own service; a miss leaves the default. */
async function saveSignupCountry(ctx: Parameters<typeof signupCountry>[0]): Promise<void> {
  const found = signupCountry(ctx);
  if (!found) return;
  try {
    const { updateProfile } = await import("@/lib/api/users");
    await updateProfile(found.userId, { country: found.country });
  } catch (err) {
    console.warn("[auth] sign-up country not saved", err);
  }
}

export const auth = betterAuth({
  baseURL: AUTH_BASE_URL,
  ...(TRUSTED_ORIGINS.length > 0 ? { trustedOrigins: TRUSTED_ORIGINS } : {}),
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
    },
  }),
  secret: process.env.AUTH_SECRET ?? "dev_secret",
  emailAndPassword: {
    enabled: true,
    /*
     * SIGN-UP CODE. An account made with email and password cannot be used
     * until its 6 digit code is entered. Before this, anyone could register
     * somebody else's address with a password of their own.
     * Owner, 22 December 2026: "send a code when they sign up for them to input
     * as part of sign up process".
     * Sign-up makes no session, and sign-in to an unverified account is refused
     * with EMAIL_NOT_VERIFIED. Google arrives already verified.
     */
    requireEmailVerification: true,
    minPasswordLength: 8,
    // A reset is what somebody does when another person has the account.
    revokeSessionsOnPasswordReset: true,
    // Runs before the address is marked verified: see account-claim.ts.
    onPasswordReset: async ({ user }) => {
      await claimOnPasswordReset(user.id);
    },
  },
  /*
   * Google or Apple may join an account whose address was never verified.
   * Better Auth 1.7 refuses that by default, which would lock the owner of the
   * inbox out of an account somebody else registered. It is safe here because
   * account-claim.ts removes the unproven password and sessions first.
   */
  account: { accountLinking: { requireLocalEmailVerified: false } },
  // Phase 8.1 SSO providers. Each block activates only when both env vars
  // are present - keeps the auth instance bootable without creds in dev.
  socialProviders: {
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
    ...(process.env.APPLE_CLIENT_ID && process.env.APPLE_CLIENT_SECRET
      ? {
          apple: {
            clientId: process.env.APPLE_CLIENT_ID,
            clientSecret: process.env.APPLE_CLIENT_SECRET,
          },
        }
      : {}),
  },
  session: {
    // The row lives a week and slides forward as it is used. Browsers get a
    // much shorter three-hour idle window on top of this, enforced in
    // `lib/auth/idle.ts`; the app keeps the week and locks behind biometrics
    // instead. `updateAge` is what makes the idle clock tick, so it has to
    // stay well under that three hours.
    expiresIn: SESSION_MAX_AGE_SEC,
    updateAge: SESSION_UPDATE_AGE_SEC,
    // Kept at or below `updateAge`: a request served from the cached cookie
    // never reaches the database, so it neither slides the session nor lets
    // the idle check see it.
    cookieCache: { enabled: true, maxAge: SESSION_UPDATE_AGE_SEC, version: sessionCacheVersion },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 30,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/sign-up/email": { window: 60, max: 5 },
      "/forget-password": { window: 60, max: 3 },
      "/reset-password": { window: 60, max: 5 },
      // SIGN-UP CODE: sending mail is the costly one; checking allows the five
      // tries a code has, plus typos on a second code.
      "/email-otp/send-verification-otp": { window: 60, max: 3 },
      "/email-otp/verify-email": { window: 60, max: 10 },
      "/email-otp/check-verification-otp": { window: 60, max: 10 },
    },
  },
  /**
   * Verification links, which the platform had no configuration for at all.
   *
   * Sign-up is verified by code, not by link (SIGN-UP CODE above; this comment
   * said verification was not required until 22 December 2026), so no link is
   * sent on sign-up or sign-in. But `changeEmail` refuses to run without this
   * block, so asking to
   * change your email answered "Verification email isn't enabled" and nothing
   * happened, which is a strange thing to tell somebody who never asked for
   * verification.
   *
   * `sendEmail` logs to the console when no email transport is configured, so
   * this works in development without a mail provider.
   */
  emailVerification: {
    // SIGN-UP CODE: the code replaces the link, and entering it signs in.
    sendOnSignUp: false,
    sendOnSignIn: false,
    autoSignInAfterVerification: true,
    async sendVerificationEmail({
      user,
      url,
    }: {
      user: { email: string };
      url: string;
    }) {
      const mail = verifyEmail({ url });
      await sendEmail({ to: user.email, ...mail });
    },
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
      },
      handle: {
        type: "string",
        required: false,
      },
    },
    /**
     * Let somebody correct the address they sign in with.
     *
     * Settings displayed an email at all, so not being able to change it was
     * already odd; worse, the address it displayed was fabricated from the
     * handle, so people were looking at one they had never used. With the real
     * one now on screen, the obvious next question is how to change it.
     *
     * The new address is only written once its link is clicked, so mail that
     * never arrives leaves the old, working address in place.
     */
    changeEmail: {
      enabled: true,
      /**
       * Confirmation goes to the address currently on the account.
       *
       * That is the one that matters: if somebody else has the session, the
       * person who owns the account is the one who should hear about it, and
       * they still hold the old inbox. Sending to the new address instead would
       * ask the person making the change to approve their own change.
       *
       * `sendEmail` falls back to a console log when no email transport is
       * configured, so this works in development without a mail provider.
       */
      async sendChangeEmailVerification({
        user,
        newEmail,
        url,
      }: {
        user: { email: string };
        newEmail: string;
        url: string;
      }) {
        const mail = changeEmailRequested({ newEmail, url });
        await sendEmail({ to: user.email, ...mail });
      },
    },
  },
  advanced: {
    cookiePrefix: "evotv",
    /**
     * Share the session cookie across evotv.co, www., app. and api.
     *
     * Without this the cookie is host-only, and OAuth breaks in a way that
     * looks like a provider problem but is not. The social flow redirects to
     * `baseURL`, which is api.evotv.co, so Google returns the user there, the
     * callback sets a cookie for api.evotv.co, and then sends them on to
     * evotv.co, where that cookie does not exist. Sign-in appears to do
     * nothing at all.
     *
     * It is also what lets app.evotv.co eventually 301 to the apex without
     * signing everyone out on the way.
     *
     * Set COOKIE_DOMAIN in production, to `.evotv.co`. Left unset the cookie
     * stays host-only, which is correct for localhost, where a domain
     * attribute would be rejected outright.
     */
    ...(process.env.COOKIE_DOMAIN
      ? {
          crossSubDomainCookies: {
            enabled: true,
            domain: process.env.COOKIE_DOMAIN,
          },
        }
      : {}),
    generateId: () =>
      "user_" +
      Array.from(crypto.getRandomValues(new Uint8Array(12)))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(""),
  },
  // Bearer plugin: lets the RN client send `Authorization: Bearer <token>`
  // instead of cookies. The token is the same value as `session.token`.
  // Sign-in returns the token in the response; the RN client stores it via
  // expo-secure-store and attaches it to every subsequent request.
  //
  // emailOTP plugin: powers /api/auth/email-otp/{send-verification-otp,
  // verify-email, sign-in-with-otp, forget-password}. Backend issues 6-digit
  // codes (Better-Auth manages generation + lookup + expiry); we just send
  // the email. In dev, with no email transport configured, `sendEmail` falls
  // back to a log line so the OTP is visible in the server log.
  plugins: [
    bearer(),
    emailOTP({
      otpLength: 6,
      expiresIn: CODE_LIFETIME_SEC,
      allowedAttempts: CODE_ATTEMPTS,
      // Never readable in the database (R63).
      storeOTP: "encrypted",
      sendVerificationOnSignUp: true,
      // Signing in by code must not create an account: that would be a second
      // way to sign up, with no bot check on it.
      disableSignUp: true,
      async sendVerificationOTP({ email, otp, type }) {
        const { subject, text, html } =
          type === "email-verification"
            ? signupCodeEmail({ code: otp, minutes: CODE_LIFETIME_SEC / 60 })
            : renderOtpEmail({ otp, type });
        await sendEmail({ to: email, subject, text, html });
      },
    }),
  ],

  hooks: {
    // Sign-up is refused without a solved bot check (R68). Then SIGN-UP CODE,
    // then a change-of-address link from before the account was claimed.
    before: createAuthMiddleware(async (ctx) => {
      await requireBotCheck(ctx.path, ctx.headers?.get(BOT_CHECK_HEADER));
      await codeBefore(ctx);
      if (ctx.path !== "/verify-email") return;
      const token = (ctx.query as { token?: string } | undefined)?.token;
      if (token && (await isFromBeforeClaim(token))) {
        throw new APIError("UNAUTHORIZED", { code: "INVALID_TOKEN", message: "Invalid token" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      await codeAfter(ctx, sendSignupCode);
      await saveSignupCountry(ctx);
      // A role invitation waiting for this person (it never fails the request).
      await applyInvitationAfter(ctx);
    }),
  },

  /**
   * Block sign-in for users with an active `suspended` or `banned` sanction.
   * Better-Auth fires `session.create.before` right before a row is written
   * to `session`; throwing here aborts the sign-in flow.
   *
   * Existing sessions are revoked by the sanction-issue route itself.
   */
  databaseHooks: {
    account: {
      create: {
        before: async (account, context) => {
          // An inbox proof on an unverified password account: see account-claim.ts.
          await claimOnSocialLink(account, context?.path);
          /*
           * Keep the ID token of a login made from the app. Better Auth stores it
           * for the browser round trip only, and a role invitation reads from it
           * which address the login is for (lib/auth/invite-proof.ts).
           */
          const sent = (context?.body as { idToken?: { token?: string } } | undefined)?.idToken?.token;
          if (account.idToken || !sent) return;
          return { data: { ...account, idToken: sent } };
        },
      },
    },
    user: {
      update: {
        before: async (change, context) => {
          await claimOnEmailCode(change, context);
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const userId = (session as { userId: string }).userId;
          if (userId) {
            const blocked = await isAccountBlocked(userId);
            if (blocked) {
              throw new Error("ACCOUNT_SUSPENDED");
            }
          }
          return { data: session };
        },
        after: async (session) => {
          // Forensic login event - best-effort, never blocks sign-in.
          try {
            const { recordLoginEvent } = await import("./login-events");
            await recordLoginEvent(session as { userId: string });
          } catch (err) {
            console.warn("[auth] login-event write failed", err);
          }

          /*
           * One account, one device.
           *
           * A subscription that can be signed into on ten phones is one
           * subscription ten people use, and the paid tier is the business. The
           * newest sign-in wins deliberately: that person is present, while the
           * other session may be a phone in a drawer, and refusing the new one
           * would lock out the account holder rather than the sharer.
           *
           * Best-effort, like the event above: a failure here must never turn a
           * valid sign-in into an error.
           */
          try {
            const { endOtherSessions } = await import("./one-device");
            const row = session as { id: string; userId: string };
            if (row.userId && row.id) await endOtherSessions(row.userId, row.id);
          } catch (err) {
            console.warn("[auth] one-device cleanup failed", err);
          }
        },
      },
    },
  },
});

export type Session = typeof auth.$Infer.Session;
export type SessionUser = Session["user"];
