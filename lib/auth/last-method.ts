/**
 * Which way this device signed in last (R92). The method's name only, never the
 * address or a token. The app uses the same key.
 */
const KEY = "evotv.lastSignInMethod";

export type SignInMethod = "google" | "email";

export function readLastMethod(): SignInMethod | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "google" || v === "email" ? v : null;
  } catch {
    return null;
  }
}

export function rememberMethod(method: SignInMethod): void {
  try {
    window.localStorage.setItem(KEY, method);
  } catch {
    // Storage blocked: the badge is a convenience, signing in still works.
  }
}
