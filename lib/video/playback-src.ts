/**
 * A player keeps the address it is playing. The server hands out a new token for the same video every ten minutes;
 * swapping it in would reload the player mid-picture, so the one in use stays until the video itself changes or the
 * server refuses it (lib/access/token.ts: a token in use does not lapse).
 */
const TOKEN = [/([?&]t=)([^&#]+)/, /(\/api\/media\/)([^/?#]+)/];

export function tokenOf(url: string): string | null {
  for (const re of TOKEN) {
    const m = re.exec(url);
    if (m) return m[2]!;
  }
  return null;
}

export function withToken(url: string, token: string): string {
  for (const re of TOKEN) if (re.test(url)) return url.replace(re, (_, head: string) => head + token);
  return url;
}

export const sameVideo = (a: string, b: string) => withToken(a, "") === withToken(b, "");
