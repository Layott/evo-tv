import "server-only";

/**
 * The origin players are handed, without a trailing slash, or "" when none is configured.
 *
 * Production has no `NEXT_PUBLIC_APP_URL`; what it does have is `BETTER_AUTH_URL`, which is the API origin both
 * clients already talk to. An empty answer still works for the website, which resolves a path against its own
 * origin, so this degrades rather than breaks.
 */
export function apiOrigin(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
}
