import type { PriceComparison } from "@/lib/content/premium-comparisons";
import { formatNgn } from "@/components/profile/ngn";

/**
 * The rungs under a buy button (R93), shared by /upgrade, the paywall and
 * checkout. The data comes from the premium tier the server sends; nothing
 * here holds a price or a promise of its own.
 */

function checked(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function ComparisonLine({ row }: { row: PriceComparison }) {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {row.item}: <span className="text-foreground">{formatNgn(row.priceNgn)}</span>{" "}
      (
      <a href={row.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {row.source}
      </a>
      , checked {checked(row.checkedOn)})
    </p>
  );
}

export function Promises({
  promises,
}: {
  promises: { cancel: string; refund: string; reminder: string };
}) {
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
      <p>{promises.reminder}</p>
      <p>{promises.cancel}</p>
      <p>{promises.refund}</p>
    </div>
  );
}
