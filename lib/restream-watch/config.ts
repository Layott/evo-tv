/** Which watchers are switched on, from the server's environment. Keys are read here and never sent anywhere else. */

export interface WatcherConfig {
  youtube: { apiKey: string } | null;
  twitch: { clientId: string; clientSecret: string } | null;
  /** The worker holds the session; the app only needs to know it is meant to be running. */
  telegram: boolean;
}

export function watcherConfig(env: Record<string, string | undefined> = process.env): WatcherConfig {
  return {
    youtube: env.YOUTUBE_API_KEY ? { apiKey: env.YOUTUBE_API_KEY } : null,
    twitch:
      env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET
        ? { clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET }
        : null,
    telegram: Boolean(env.TELEGRAM_API_ID && env.TELEGRAM_API_HASH && env.TELEGRAM_SESSION),
  };
}
