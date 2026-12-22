/**
 * Carries the address from "forgot password" to "set a new password" without
 * putting it in the URL (R54). Held for this tab only and dropped after use.
 * Storage that is blocked just means the person types the address again.
 */
const KEY = "evotv.resetEmail";

export function rememberResetEmail(email: string): void {
  try {
    window.sessionStorage.setItem(KEY, email);
  } catch {
    // Blocked storage: nothing to carry.
  }
}

export function readResetEmail(): string {
  try {
    return window.sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function forgetResetEmail(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing stored, nothing to drop.
  }
}
