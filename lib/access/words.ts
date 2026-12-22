/**
 * The sentences said beside a price (R93), shared by the web screen, the API the app reads and the Terms page, so
 * the three cannot say different things. Each one is true in the code or the Terms today.
 */
export const PPV_PROMISES = {
  once: "You pay once. Nothing renews.",
  cancelled: "If a paid broadcast is cancelled, tell us.",
  refund:
    "Refunds follow Nigerian consumer law. If the service was not delivered as described, tell us and we will put it right.",
} as const;

export function accessLengthWords(days: number | null): string {
  if (days === null) return "Yours to keep";
  return days === 1 ? "Access for 1 day" : `Access for ${days} days`;
}

/** A fixed zone, so the server and the browser print the same day. */
const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Africa/Lagos",
});

export function accessEndsWords(expiresAt: string | null): string {
  return expiresAt === null ? "Yours to keep" : `Your access ends on ${DAY.format(new Date(expiresAt))}`;
}

export const nairaWords = (n: number) => `₦${n.toLocaleString("en-NG")}`;
