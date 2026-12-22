/**
 * How the person in front of us got in.
 * `password`: they just typed this account's password.
 * `inbox_code_in_session`: already inside this account, they entered the code mailed to its address.
 * `other`: Google, a sign-in code, or a session opened earlier.
 */
export type Proof = "password" | "inbox_code_in_session" | "other";

/**
 * Has this person proved the invited address is theirs, and only theirs?
 *
 * Sign-up does not verify addresses, so anybody can open an account on somebody
 * else's. Better Auth then marks that account verified when the real owner uses
 * Google or a mailed code, and leaves the first password working. So a verified
 * flag on an account with a password proves nothing about who holds the password.
 */
export function mayApply(input: {
  tokenMatches: boolean;
  emailVerified: boolean;
  hasPassword: boolean;
  proof: Proof;
}): boolean {
  if (!input.hasPassword) return input.tokenMatches || input.emailVerified;
  if (input.tokenMatches) {
    // Unverified with a password: the password is the only way in.
    return input.proof === "password" || !input.emailVerified;
  }
  return input.emailVerified && input.proof === "inbox_code_in_session";
}
