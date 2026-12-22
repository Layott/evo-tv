"use client";

import { accountIncludes } from "@/lib/plans/model";
import * as React from "react";
import Link from "next/link";
import { Loader2, CreditCard, ArrowLeft, BadgeCheck } from "@/components/icons";
import { toast } from "sonner";

import { useAuth } from "@/components/providers";
import { FAILED_CHARGE_SENTENCE } from "@/lib/content/premium-promises";
import { cancelMySubscription, getPlanState } from "@/lib/client";
import type { Subscription } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { formatNgn } from "@/components/profile/ngn";
import { Badge } from "@/components/ui/badge";

export default function BillingPage() {
  const { user, includedTier } = useAuth();
  const [sub, setSub] = React.useState<Subscription | null>(null);
  const [state, setState] = React.useState<Awaited<ReturnType<typeof getPlanState>>>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!user) return;
    (async () => {
      const s = await getPlanState();
      setState(s);
      setSub(s?.subscription ?? null);
      setLoading(false);
    })();
  }, [user]);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  /*
   * Only payments that happened.
   *
   * This invented three rows whenever a subscription existed, with references
   * "PS_2026_02", "PS_2026_01" and "PS_2025_12" and dates counted backwards
   * from today, so a viewer who subscribed yesterday was shown two months of
   * charges they never paid. On a billing page that is not a placeholder, it is
   * a false financial record.
   *
   * There is no payments table: the platform keeps the subscription, and
   * Paystack keeps the transactions. So the only payment we can honestly
   * evidence is the one that created this subscription, and the receipt trail
   * lives with the processor.
   */
  const history = sub
    ? [
        {
          date: new Date(sub.createdAt).toLocaleDateString(),
          amount: sub.priceNgn,
          ref: sub.providerSubId || sub.id,
        },
      ]
    : [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
      <Link
        href="/settings"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to settings
      </Link>
      <h1 className="text-xl font-bold text-foreground">Billing</h1>
      <p className="text-sm text-muted-foreground">Subscription, payment method, and receipts.</p>

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card/40 p-5">
          <div className="flex items-start gap-3">
            <BadgeCheck className={sub ? "size-6 text-sky-400" : "size-6 text-muted-foreground"} />
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-foreground">
                  {sub ? sub.planName : "Free plan"}
                </h2>
                {sub ? (
                  <Badge className="bg-sky-500 text-ink">
                    {sub.status === "past_due" ? "Card declined" : "Active"}
                  </Badge>
                ) : null}
              </div>
              {sub ? (
                <>
                  <p className="mt-1 text-sm text-foreground/80">
                    {formatNgn(sub.priceNgn)} paid
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {sub.status === "past_due"
                      ? `Your last payment was declined. ${FAILED_CHARGE_SENTENCE} Pay again with another card to carry on.`
                      : sub.autoRenew
                        ? `${state?.renewing?.planName ?? sub.planName} renews automatically. Your card is charged ${formatNgn(sub.priceNgn)} on ${new Date(
                            sub.nextChargeAt ?? sub.currentPeriodEnd,
                          ).toLocaleDateString()}.`
                        : `Ends ${new Date(sub.currentPeriodEnd).toLocaleDateString()}. Nothing is charged automatically. To have it renew, pay again with Renew automatically ticked.`}
                  </p>
                  {state?.then ? (
                    <p className="text-xs text-muted-foreground">
                      {sub.planName} until {new Date(state.then.from).toLocaleDateString()}, then{" "}
                      {state.then.planName} until {new Date(state.then.until).toLocaleDateString()}.
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="mt-1 text-sm text-foreground/80">
                  Upgrade for ad-free, 1080p and early VOD access.
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {!sub && accountIncludes(includedTier, "premium") ? (
                  <p className="text-sm text-muted-foreground">Premium comes with your account.</p>
                ) : accountIncludes(includedTier, "plus") ? null : (
                  <Button asChild className="h-11 bg-sky-500 text-ink hover:bg-sky-400">
                    <Link href="/upgrade">{sub ? "Change plan" : "Upgrade"}</Link>
                  </Button>
                )}
                {sub && sub.status !== "canceled" && (sub.autoRenew || sub.status === "active") ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="secondary" className="h-11">
                        {sub.autoRenew ? "Turn off automatic renewal" : "Cancel subscription"}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {sub.autoRenew ? "Turn off automatic renewal?" : `Cancel ${sub.planName}?`}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {sub.autoRenew ? "Your card is not charged again. " : ""}
                          {sub.status === "past_due"
                            ? FAILED_CHARGE_SENTENCE
                            : `Your ${sub.planName} benefits stay active until ${new Date(
                                sub.currentPeriodEnd,
                              ).toLocaleDateString()}.`}
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep {sub.planName}</AlertDialogCancel>
                        {/* This showed a success toast and cancelled nothing.
                            The endpoint has always existed. */}
                        <AlertDialogAction
                          className="bg-red-500 text-white hover:bg-red-500/90"
                          onClick={async () => {
                            try {
                              await cancelMySubscription();
                              setSub({
                                ...sub,
                                status: sub.status === "past_due" ? "past_due" : "canceled",
                                autoRenew: false,
                              });
                              toast.success(
                                "Done. Your plan runs to the end of the period you paid for.",
                              );
                            } catch (err) {
                              toast.error((err as Error).message);
                            }
                          }}
                        >
                          {sub.autoRenew ? "Turn it off" : "Confirm cancel"}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card/40 p-5">
          <h2 className="text-base font-semibold text-foreground">Payment method</h2>
          <p className="text-sm text-muted-foreground">Managed securely via Paystack.</p>
          {/*
            No invented card.

            This printed "Visa 4242, expires 09 / 27" for every account,
            including accounts that have never paid for anything. It is the test
            card number, it was never read from anywhere, and a billing screen
            that shows somebody a card they do not own is the last place to put
            a placeholder.

            The platform does not store card details at all: Paystack charges
            per transaction and we keep the subscription, not the instrument. So
            the honest answer is what happens at the next payment, and that is what this
            now says.
          */}
          <div className="mt-4 flex items-center gap-3 rounded-xl bg-background p-4">
            <CreditCard className="size-6 text-[#00C3F7]" />
            <div className="min-w-0 flex-1">
              {sub ? (
                <>
                  <p className="text-sm font-semibold text-foreground">
                    Charged through <span className="text-[#00C3F7]">Paystack</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {sub.autoRenew
                      ? "Paystack keeps your card for the monthly charge. EVO TV never sees the number."
                      : "You are asked for your card each time you pay. Nothing is stored here."}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-foreground">
                    No payment method needed
                  </p>
                  <p className="text-xs text-muted-foreground">
                    You are on the free tier. Paystack handles payment when you
                    subscribe.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-border bg-card/40 p-5">
        <h2 className="text-base font-semibold text-foreground">Payment history</h2>
        <Table className="mt-3">
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-sm text-muted-foreground">
                  No payments yet.
                </TableCell>
              </TableRow>
            ) : (
              history.map((h) => (
                <TableRow key={h.ref}>
                  <TableCell>{h.date}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{h.ref}</TableCell>
                  <TableCell>{formatNgn(h.amount)}</TableCell>
                  <TableCell className="text-right">
                    <Badge className="bg-sky-500 text-ink">
                      Paid
                    </Badge>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
