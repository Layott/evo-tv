/**
 * The site's own address.
 *
 * Sitemap entries and canonical URLs have to be absolute, and getting this
 * wrong points search engines at somebody else's host. It is an env var so a
 * preview deployment does not advertise itself as production.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://evotv.co"
).replace(/\/$/, "");

/**
 * The public API's address, as shown to people: the curl example on
 * /api-access, and anything else that documents the API. Same pattern as
 * SITE_URL, so it is readable in the browser and right in production by default.
 * Server code that needs the running API's own origin uses AUTH_BASE_URL from
 * lib/auth instead, which follows BETTER_AUTH_URL.
 */
export const API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_URL ?? "https://api.evotv.co"
).replace(/\/$/, "");
