import { sha256 } from "@noble/hashes/sha2.js";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * The ALTCHA search: the number n for which SHA-256(salt + n) is the challenge.
 *
 * Synchronous on purpose. WebCrypto's digest is one async round trip per
 * attempt, which took seconds over thousands of attempts and froze the page.
 *
 * Looks from `from` to `to`, both included; null when it is not in that range.
 */
export function findNumber(salt: string, challenge: string, from: number, to: number): number | null {
  const target = hexToBytes(challenge);
  for (let n = from; n <= to; n++) {
    const digest = sha256(utf8ToBytes(salt + n));
    let i = 0;
    while (i < digest.length && digest[i] === target[i]) i++;
    if (i === digest.length) return n;
  }
  return null;
}
