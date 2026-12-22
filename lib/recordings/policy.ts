/**
 * Which broadcasts are recorded, decided once (owner, 22 December 2026).
 *
 * Every reader asks this: the recorder's plan, the admin screen that explains why a channel has no replays, and
 * the tests. Nothing else may decide it, so there is exactly one place where "the 24/7 channel is never recorded"
 * lives ("The 24/7 stay excluded from replays").
 */

export interface RecordableStream {
  ingestKind: string;
  isMainChannel: boolean;
  replaysEnabled: boolean;
  deletedAt: string | null;
}

export type RecordDecision =
  | { record: true }
  | { record: false; reason: "main_channel" | "replays_off" | "not_rtmp" | "deleted" };

export function recordDecision(stream: RecordableStream): RecordDecision {
  if (stream.deletedAt) return { record: false, reason: "deleted" };
  // Checked before the switch: the 24/7 channel is excluded even if somebody turned replays on for it.
  if (stream.isMainChannel) return { record: false, reason: "main_channel" };
  if (!stream.replaysEnabled) return { record: false, reason: "replays_off" };
  // Only our own nginx output exists on disk for the recorder to copy.
  if (stream.ingestKind !== "rtmp") return { record: false, reason: "not_rtmp" };
  return { record: true };
}

export function isRecordable(stream: RecordableStream): boolean {
  return recordDecision(stream).record;
}

/**
 * A broadcast shorter than this leaves no replay. An encoder test, a key check, a false start: none of them is
 * something a viewer wants in the library.
 */
export const MIN_REPLAY_MS = 30_000;

/**
 * How long a recording may sit in `finalizing` waiting for the recorder before the app finishes it alone. The
 * recorder normally answers within one poll; this only matters when it is down.
 */
export const FINALIZE_TIMEOUT_MS = 10 * 60_000;

/** Where a recording's files live, relative to the storage root. */
export function recordingStoragePrefix(recordingId: string): string {
  return `recordings/${recordingId}`;
}

/**
 * The replay's title: the channel's title and the day the broadcast began, in Lagos time, which is the channel's
 * own clock. "EVO Anime Live, 22 December 2026". An admin can rename it in the Library like any video.
 */
export function replayTitleFor(streamTitle: string, sessionStartedAt: string): string {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(sessionStartedAt));
  return `${streamTitle.trim()}, ${day}`;
}
