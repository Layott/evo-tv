import "server-only";
import { hkdfSync } from "node:crypto";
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
 * cheap Android phone hashing in JavaScript: about a second, not ten.
 */
const MAX_NUMBER = 50_000;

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
  const secret = process.env.AUTH_SECRET ?? "dev_secret";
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

/** Signatures already spent, when there is no Valkey: signature -> expiry (ms). */
const spent = new Map<string, number>();

function claimLocally(signature: string, expiresAt: number): boolean {
  const now = Date.now();
  if (spent.size > 5000) {
    for (const [k, until] of spent) if (until <= now) spent.delete(k);
  }
  if ((spent.get(signature) ?? 0) > now) return false;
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

export async function verifyBotCheck(header: string | null | undefined): Promise<BotCheckResult> {
  if (!header) return { ok: false, code: "BOT_CHECK_REQUIRED" };
  const failed = { ok: false, code: "BOT_CHECK_FAILED" } as const;

  const payload = decode(header);
  if (!payload) return failed;

  try {
    if (!(await verifySolution(payload, hmacKey(), true))) return failed;
    const expiresAt = Number(extractParams(payload).expires) * 1000;
    if (!Number.isFinite(expiresAt)) return failed;
    if (!(await claim(payload.signature, expiresAt))) return failed;
  } catch {
    return failed;
  }
  return { ok: true };
}
