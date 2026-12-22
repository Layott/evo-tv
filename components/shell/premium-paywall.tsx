"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Lock, X } from "@/components/icons";
import * as React from "react";
import { listTiers } from "@/lib/client";
import { formatNgn } from "@/components/profile/ngn";
import { ComparisonLine, Promises } from "@/components/upgrade/premium-ladder";

interface Props {
  open: boolean;
  onClose?: () => void;
  title?: string;
  subtitle?: string;
  /** Which content kind is being gated (affects copy). */
  kind?: "stream" | "vod" | "clip" | "generic";
}

export function PremiumPaywallModal({
  open,
  onClose,
  title,
  subtitle,
  kind = "stream",
}: Props) {
  const router = useRouter();
  const { data: tiers = [] } = useQuery({
    queryKey: ["tiers"],
    queryFn: () => listTiers(),
  });
  // The cheapest plan on sale that opens premium programmes.
  const premium = tiers
    .filter((t) => t.onSale && t.capabilities?.includes("premiumContent"))
    .sort((a, b) => a.priceNgn - b.priceNgn)[0];
  const compare =
    premium?.comparisons?.find((c) => c.priceNgn > premium.priceNgn) ??
    premium?.comparisons?.[0];

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  const heading = title ?? "Premium content";
  const line =
    subtitle ??
    (kind === "stream"
      ? "This stream is for Premium subscribers. Upgrade to watch it, in HD and with no ad breaks."
      : kind === "vod"
      ? "This VOD is exclusive to Premium subscribers. Upgrade to watch it, in HD and with no ad breaks."
      : kind === "clip"
      ? "This clip is Premium-only. Upgrade to watch."
      : "This content is reserved for Premium subscribers.");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="paywall-heading"
      className="fixed inset-0 z-[120] flex items-end justify-center px-4 pb-4 sm:items-center sm:pb-0"
    >
      <button
        type="button"
        aria-label="Close paywall"
        onClick={onClose}
        className="absolute inset-0 bg-black/75 backdrop-blur-sm"
      />

      {/* Elevation is neutral black, not a sky-blue bloom, and the panel is a
          filled surface rather than a tinted outline. A dialog is one of the
          few things that genuinely floats, so it keeps its shadow. */}
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-card shadow-2xl shadow-black/50">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:bg-card hover:text-sky-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        <div className="relative p-6 pb-4">
          {/* The blurred sky-blue orb that used to sit behind the lock is gone.
              The icon tile carries the accent as a fill instead. */}
          <div className="relative mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-muted text-sky-400">
            <Lock className="h-5 w-5" />
          </div>
          <div className="text-center">
            <div className="mb-1 text-xs font-semibold text-amber-300">
              {premium ? `Premium, ${formatNgn(premium.priceNgn)} for ${premium.periodDays} days` : "Premium"}
            </div>
            <h2 id="paywall-heading" className="text-xl font-semibold tracking-tight text-foreground">
              {heading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{line}</p>
          </div>
        </div>

        <div className="space-y-3 px-6 pb-4">
          {compare ? <ComparisonLine row={compare} /> : null}
          {premium?.promises ? <Promises promises={premium.promises} /> : null}
        </div>

        <div className="flex flex-col gap-1 bg-background/60 p-5">
          <button
            type="button"
            onClick={() => {
              onClose?.();
              router.push(premium ? `/checkout?plan=${premium.id}` : "/upgrade");
            }}
            className="flex min-h-12 items-center justify-center rounded-full bg-sky-500 px-4 text-base font-semibold text-ink hover:bg-sky-400"
          >
            {premium ? `Get Premium for ${formatNgn(premium.priceNgn)}` : "Get Premium"}
          </button>
          <Link
            href="/discover"
            onClick={onClose}
            className="flex min-h-11 items-center justify-center text-sm text-muted-foreground hover:text-foreground"
          >
            Browse free content
          </Link>
        </div>
      </div>
    </div>
  );
}
