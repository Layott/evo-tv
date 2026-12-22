/** When the picture watchers look. Pure. */

export const SEARCH_EVERY_MS = 10 * 60_000;
/** Cron runs a few seconds early or late; a run this close to due is due. */
const CRON_SLACK_MS = 30_000;

export interface Watch {
  kind: "event" | "stream";
  targetId: string;
  startsAt: string | null;
  endsAt: string | null;
  enabled: boolean;
}

/**
 * A watch is on inside its window. A channel watch with no window is on while that channel is live.
 */
export function isWatchActive(watch: Watch, liveStreamIds: ReadonlySet<string>, now: number): boolean {
  if (!watch.enabled) return false;
  if (watch.startsAt && now < Date.parse(watch.startsAt)) return false;
  if (watch.endsAt && now >= Date.parse(watch.endsAt)) return false;
  if (watch.startsAt || watch.endsAt) return true;
  return watch.kind === "stream" && liveStreamIds.has(watch.targetId);
}

export function isSearchDue(lastRunAt: number | null, now: number): boolean {
  return lastRunAt === null || now - lastRunAt >= SEARCH_EVERY_MS - CRON_SLACK_MS;
}
