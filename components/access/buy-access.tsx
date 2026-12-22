"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/providers";
import { buyOption, fetchItemSale, type BuyOption } from "@/lib/client/access";
import type { ItemType } from "@/lib/access/rules";
import { accessEndsWords, accessLengthWords, nairaWords } from "@/lib/access/words";

/**
 * Buying one video (pay per view). Asks the paid access model what is on sale and whether this viewer already has
 * it; no price, length or rule is written here. Renders nothing for an item that is not sold.
 *
 * The first option is the main button; the admin's order decides which that is.
 */
export function BuyAccess({ itemType, itemId, title }: { itemType: ItemType; itemId: string; title: string }) {
  const { user, ready } = useAuth();
  const pathname = usePathname();

  const q = useQuery({
    queryKey: ["item-sale", itemType, itemId, user?.id ?? null],
    queryFn: () => fetchItemSale(itemType, itemId),
    // A price the admin edits shows here without a reload.
    refetchInterval: 60_000,
    enabled: ready && Boolean(itemId),
  });

  const buy = useMutation({
    mutationFn: buyOption,
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
    onError: (e: Error) => toast.error(e.message),
  });

  // The answer from checkout, said once.
  React.useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("purchase");
    if (!result) return;
    if (result === "done") toast.success("Payment received. Enjoy.");
    else toast.error("That payment did not go through. You have not been given access.");
    url.searchParams.delete("purchase");
    window.history.replaceState(null, "", url.toString());
  }, []);

  const sale = q.data;
  if (!sale?.paid) return null;

  if (sale.access) {
    return (
      <p className="rounded-xl bg-card px-4 py-3 text-sm font-semibold text-foreground">
        {sale.access.grant === "purchase"
          ? accessEndsWords(sale.access.expiresAt)
          : sale.access.grant === "member"
            ? "Included in your plan"
            : "Open to you as staff"}
      </p>
    );
  }

  const [main, ...others] = sale.options;
  const signInHref = `/login?next=${encodeURIComponent(pathname)}`;

  return (
    <section aria-label="Buy access" className="space-y-4 rounded-2xl bg-card p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-bold text-foreground">Watch {title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {main ? "Pay once and watch it on your account, on the web or in the app." : "This replay is not sold on its own."}
          {sale.includedFor === "premium" ? " Premium and Premium Plus members watch it free." : null}
          {sale.includedFor === "plus" ? " Premium Plus members watch it free." : null}
        </p>
      </div>

      {main ? (
        <>
          {sale.signedIn ? (
            <Button
              className="h-12 w-full text-base sm:w-auto sm:px-8"
              disabled={buy.isPending}
              onClick={() => buy.mutate(main.id)}
            >
              Buy for {nairaWords(main.priceNgn)}
            </Button>
          ) : (
            <Button asChild className="h-12 w-full text-base sm:w-auto sm:px-8">
              <Link href={signInHref}>Sign in to buy for {nairaWords(main.priceNgn)}</Link>
            </Button>
          )}
          <p className="text-sm text-muted-foreground">{describe(main)}</p>

          {others.length > 0 ? (
            <ul className="space-y-2">
              {others.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 rounded-xl bg-background px-3 py-2">
                  <span className="min-w-0 text-sm text-foreground">
                    <span className="block font-semibold">{nairaWords(o.priceNgn)}</span>
                    <span className="block text-muted-foreground">{describe(o)}</span>
                  </span>
                  {sale.signedIn ? (
                    <Button variant="secondary" className="h-11 shrink-0" disabled={buy.isPending} onClick={() => buy.mutate(o.id)}>
                      Buy
                    </Button>
                  ) : (
                    <Button asChild variant="secondary" className="h-11 shrink-0">
                      <Link href={signInHref}>Sign in to buy</Link>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="space-y-1 text-xs text-muted-foreground">
            <p>{sale.promises.once}</p>
            <p>
              {sale.promises.cancelled} {sale.promises.refund}{" "}
              <Link href="/terms" className="underline">
                Terms
              </Link>
            </p>
          </div>
        </>
      ) : null}
    </section>
  );
}

function describe(o: BuyOption): string {
  return `${o.label}. ${accessLengthWords(o.accessDays)}${o.includesReplay ? ", replay included" : ""}.`;
}

/** What stands where the player would be, for an item this viewer has not bought. */
export function LockedForSale({ poster }: { poster: string }) {
  return (
    <div className="relative flex aspect-video w-full items-center justify-center bg-background">
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- admin-entered URL
        <img src={poster} alt="" className="absolute inset-0 size-full object-cover opacity-30" />
      ) : null}
      <p className="relative px-6 text-center text-base font-semibold text-foreground">
        Buy access below to watch this.
      </p>
    </div>
  );
}
