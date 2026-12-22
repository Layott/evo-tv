import "server-only";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { createChallenge, extractParams, verifySolution } from "altcha-lib";
import { redisClient } from "@/lib/sse/bus";
import { BOT_CHECK_HEADER } from "./header";

/**
 * The bot check (R68): a proof of work the server issues and verifies itself
 * (ALTCHA algorithm, no third party, no account).
 *
 * A form asks GET /api/bot-check/challenge, finds the number that hashes to the
 * challenge (`lib/bot-check/client.ts`), and sends the answer in the
 * `x-bot-check` header. The server accepts an answer once.
 */

export { BOT_CHECK_HEADER };

const LIFETIME_MS = 10 * 60 * 1000;

/**
 * Upper bound of the number to find, so the average is half of it. Sized for a
 * mid-range Android phone hashing in JavaScript (an estimate of one to two
 * seconds on average, not measured on a device). Native code solves it in
 * milliseconds, so this is a speed bump: the rate limit is what caps a bot.
 */
const MAX_NUMBER = 30_000;

export type BotCheckResult =
  | { ok: true }
  | { ok: false; code: "BOT_CHECK_REQUIRED" | "BOT_CHECK_FAILED" };

/** The sentence for each code, so every door refuses in the same words. */
export const BOT_CHECK_MESSAGES = {
  BOT_CHECK_REQUIRED: "Complete the check that you are not a bot, then try again.",
  BOT_CHECK_FAILED: "That check did not pass. Try again.",
} as const;

/** Derived from the auth secret, so there is no second secret to set or rotate. */
function hmacKey(): string {
  let secret = process.env.AUTH_SECRET;
  if (!secret) {
    // A key anyone can read in the repository would let anyone sign challenges.
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET is not set: the bot check cannot sign challenges");
    }
    secret = "dev_secret";
  }
  return Buffer.from(hkdfSync("sha256", secret, "", "evotv-bot-check", 32)).toString("hex");
}

export async function issueChallenge() {
  const c = await createChallenge({
    algorithm: "SHA-256",
    hmacKey: hmacKey(),
    maxnumber: MAX_NUMBER,
    expires: new Date(Date.now() + LIFETIME_MS),
  });
  return {
    algorithm: c.algorithm,
    challenge: c.challenge,
    maxnumber: c.maxnumber ?? MAX_NUMBER,
    salt: c.salt,
    signature: c.signature,
  };
}

/**
 * Signatures already spent: signature -> expiry (ms). The only record without
 * Valkey, and the fallback when Valkey is away.
 */
const MAX_SPENT = 50_000;
const spent = new Map<string, number>();

function claimLocally(signature: string, expiresAt: number): boolean {
  const now = Date.now();
  if ((spent.get(signature) ?? 0) > now) return false;
  if (spent.size >= MAX_SPENT) {
    // Oldest first: drop what has expired, and the oldest live ones if that is
    // not enough, so the map never grows past the cap.
    for (const [k, until] of spent) {
      if (until > now && spent.size < MAX_SPENT) break;
      spent.delete(k);
    }
  }
  spent.set(signature, expiresAt);
  return true;
}

/** True the first time a signature is seen. */
async function claim(signature: string, expiresAt: number): Promise<boolean> {
  const local = claimLocally(signature, expiresAt);
  const redis = redisClient();
  if (!redis || !local) return local;

  const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // The shared connection queues commands for as long as the broker is away,
    // so without a limit a sign-up would hang rather than fail.
    const reply = await Promise.race([
      redis.set(`evo:bot-check:${signature}`, "1", "EX", ttl, "NX"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), 1000);
      }),
    ]);
    return reply === "OK";
  } catch (err) {
    // The per-process record above still refuses a replay to this container.
    console.warn("[bot-check] replay store unavailable", (err as Error).message);
    return true;
  } finally {
    clearTimeout(timer);
  }
}

function decode(header: string) {
  if (header.length > 2000) return null;
  try {
    const p = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    if (
      p?.algorithm !== "SHA-256" ||
      typeof p.challenge !== "string" ||
      !Number.isInteger(p.number) ||
      typeof p.salt !== "string" ||
      typeof p.signature !== "string"
    ) {
      return null;
    }
    return {
      algorithm: "SHA-256" as const,
      challenge: p.challenge as string,
      number: p.number as number,
      salt: p.salt as string,
      signature: p.signature as string,
    };
  } catch {
    return null;
  }
}

/**
 * altcha-lib compares signatures with `===`, so compare in constant time here
 * first: nothing but a correct signature reaches that comparison.
 */
function signedByUs(challenge: string, signature: string, key: string): boolean {
  const expected = Buffer.from(createHmac("sha256", key).update(challenge).digest("hex"));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function verifyBotCheck(header: string | null | undefined): Promise<BotCheckResult> {
  if (!header) return { ok: false, code: "BOT_CHECK_REQUIRED" };
  const failed = { ok: false, code: "BOT_CHECK_FAILED" } as const;

  const payload = decode(header);
  if (!payload) return failed;

  // Outside the try: a missing secret is our fault and has to be loud.
  const key = hmacKey();
  if (!signedByUs(payload.challenge, payload.signature, key)) return failed;

  try {
    if (!(await verifySolution(payload, key, true))) return failed;
    const expiresAt = Number(extractParams(payload).expires) * 1000;
    if (!Number.isFinite(expiresAt)) return failed;
    if (!(await claim(payload.signature, expiresAt))) return failed;
  } catch {
    return failed;
  }
  return { ok: true };
}
