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
  /** A linked Google or Apple login that is for some other address. */
  foreignSignIn: boolean;
  tokenMatches: boolean;
  emailVerified: boolean;
  hasPassword: boolean;
  proof: Proof;
}): boolean {
  // Somebody who is not the invited address can get into this account.
  if (input.foreignSignIn) return false;
  if (!input.hasPassword) return input.tokenMatches || input.emailVerified;
  if (input.tokenMatches) {
    // Unverified with a password: the password is the only way in.
    return input.proof === "password" || !input.emailVerified;
  }
  return input.emailVerified && input.proof === "inbox_code_in_session";
}

/**
 * The address a linked Google or Apple login is for, from the ID token stored
 * when it last signed in (verified by Better Auth then, only read here).
 *
 * An account can change its address, by a link the new address clicks, while
 * keeping the login it was made with. The account then reads as the new address
 * while its old owner still signs in.
 */
export function idTokenEmail(idToken: string | null | undefined): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}
