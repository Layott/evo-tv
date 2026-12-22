import "server-only";

/**
 * The platforms' own official APIs, and their own preview pictures. Their video is never fetched.
 */

export interface Candidate {
  platform: "youtube" | "twitch";
  externalId: string;
  url: string;
  title: string;
  channelName: string;
  channelId: string;
  /** Preview pictures, best first. */
  images: string[];
  foundBy: string;
}

type Fetch = typeof fetch;
const TIMEOUT_MS = 10_000;

async function json<T>(fetcher: Fetch, url: string, init?: RequestInit): Promise<T> {
  const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  // The address can carry a key, so only the status is reported.
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.json()) as T;
}

export async function searchYouTube(term: string, apiKey: string, fetcher: Fetch = fetch): Promise<Candidate[]> {
  const params = new URLSearchParams({ part: "snippet", q: term, type: "video", eventType: "live", maxResults: "25", key: apiKey });
  const body = await json<{
    items?: Array<{
      id?: { videoId?: string };
      snippet?: { title?: string; channelTitle?: string; channelId?: string; thumbnails?: { high?: { url?: string } } };
    }>;
  }>(fetcher, `https://www.googleapis.com/youtube/v3/search?${params}`);
  return (body.items ?? []).flatMap((item) => {
    const id = item.id?.videoId;
    if (!id || !/^[A-Za-z0-9_-]{5,20}$/.test(id)) return [];
    const s = item.snippet ?? {};
    return [
      {
        platform: "youtube" as const,
        externalId: id,
        url: `https://www.youtube.com/watch?v=${id}`,
        title: s.title ?? "",
        channelName: s.channelTitle ?? "",
        channelId: s.channelId ?? "",
        images: [`https://i.ytimg.com/vi/${id}/hqdefault_live.jpg`, s.thumbnails?.high?.url ?? ""].filter(Boolean),
        foundBy: term,
      },
    ];
  });
}

let twitchToken: { token: string; clientId: string; until: number } | null = null;

async function twitchAuth(clientId: string, clientSecret: string, fetcher: Fetch): Promise<Record<string, string>> {
  if (!twitchToken || twitchToken.clientId !== clientId || twitchToken.until < Date.now()) {
    const body = await json<{ access_token: string; expires_in: number }>(fetcher, "https://id.twitch.tv/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }),
    });
    twitchToken = { token: body.access_token, clientId, until: Date.now() + (body.expires_in - 60) * 1000 };
  }
  return { "client-id": clientId, authorization: `Bearer ${twitchToken.token}` };
}

/** Live channels matching each word, then their live preview pictures. */
export async function searchTwitch(
  terms: string[],
  keys: { clientId: string; clientSecret: string },
  fetcher: Fetch = fetch,
): Promise<Candidate[]> {
  if (terms.length === 0) return [];
  const headers = await twitchAuth(keys.clientId, keys.clientSecret, fetcher);
  const found = new Map<string, string>();
  for (const term of terms) {
    const params = new URLSearchParams({ query: term, live_only: "true", first: "20" });
    const body = await json<{ data?: Array<{ id: string }> }>(fetcher, `https://api.twitch.tv/helix/search/channels?${params}`, { headers });
    for (const c of body.data ?? []) if (!found.has(c.id)) found.set(c.id, term);
  }
  const ids = [...found.keys()].slice(0, 100);
  if (ids.length === 0) return [];
  const params = new URLSearchParams({ first: "100" });
  for (const id of ids) params.append("user_id", id);
  const body = await json<{
    data?: Array<{ user_id: string; user_login: string; user_name: string; title: string; thumbnail_url: string }>;
  }>(fetcher, `https://api.twitch.tv/helix/streams?${params}`, { headers });
  return (body.data ?? []).map((s) => ({
    platform: "twitch" as const,
    // One sighting per channel, not per broadcast: that is what a person decides about.
    externalId: s.user_login,
    url: `https://www.twitch.tv/${encodeURIComponent(s.user_login)}`,
    title: s.title,
    channelName: s.user_name,
    channelId: s.user_id,
    images: [s.thumbnail_url.replace("{width}", "640").replace("{height}", "360")],
    foundBy: found.get(s.user_id) ?? "",
  }));
}

const IMAGE_HOSTS = new Set(["i.ytimg.com", "static-cdn.jtvnw.net"]);
const MAX_IMAGE = 5 * 1024 * 1024;

/** The first of these preview pictures that answers, from the platforms' picture hosts only. */
export async function fetchPreview(urls: string[], fetcher: Fetch = fetch): Promise<Buffer | null> {
  for (const url of urls) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || !IMAGE_HOSTS.has(parsed.host)) continue;
      const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
      if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) continue;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > 0 && body.length <= MAX_IMAGE) return body;
    } catch {
      // The next one.
    }
  }
  return null;
}
