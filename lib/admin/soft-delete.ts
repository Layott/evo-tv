/**
 * How a soft-deleted row says when it was deleted.
 *
 * One phrase for every list that has a bin (streams, videos, clips), so the
 * wording cannot differ between screens. Full words, not "3h ago": this sits
 * beside a Restore button and has to read at a glance on a phone.
 */
export function deletedLabel(
  deletedAt: string | null | undefined,
  now: number = Date.now(),
): string {
  if (!deletedAt) return "";
  const at = new Date(deletedAt).getTime();
  if (Number.isNaN(at)) return "Deleted";
  const diff = Math.max(0, now - at);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "Deleted just now";
  if (minutes < 60) return `Deleted ${plural(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Deleted ${plural(hours, "hour")} ago`;
  const days = Math.floor(hours / 24);
  return `Deleted ${plural(days, "day")} ago`;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** What a stream restore tells the operator about the main channel. */
export function restoredStreamMessage(isMainChannel: boolean): string {
  return isMainChannel
    ? "Stream restored. It is the main channel again."
    : "Stream restored.";
}
