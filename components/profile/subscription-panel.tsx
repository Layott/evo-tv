"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { listTiers } from "@/lib/client";
import { Unlock, BadgeCheck } from "@/components/icons";
import type { Subscription } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { formatNgn } from "./ngn";

interface Props {
  subscription: Subscription | null;
}

export function SubscriptionPanel({ subscription }: Props) {
  const { data: tiers = [] } = useQuery({
    queryKey: ["tiers"],
    queryFn: () => listTiers(),
  });
  const premium = tiers.find((t) => t.id === "premium");

  if (!subscription) {
    return (
      <div className="rounded-2xl bg-amber-500/15 p-6">
        <div className="flex items-start gap-3">
          <Unlock className="mt-1 size-6 text-amber-400" />
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-foreground">
              Go Premium
            </h3>
            <p className="mt-1 text-sm text-foreground/80">
              {premium?.tagline}
            </p>
            <Button
              asChild
              className="mt-4 bg-amber-500 text-ink hover:bg-amber-600"
            >
              <Link href="/upgrade">
                Upgrade{premium ? ` for ${formatNgn(premium.priceNgn)}` : ""}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl bg-sky-500/15 p-6">
      <div className="flex items-start gap-3">
        <BadgeCheck className="mt-1 size-6 text-amber-400" />
        <div className="flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold text-foreground">
              {subscription.planName}
            </h3>
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-300">
              {subscription.status}
            </span>
          </div>
          <p className="mt-1 text-sm text-foreground/80">
            {formatNgn(subscription.priceNgn)} paid, runs until{" "}
            {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/settings/billing">Manage billing</Link>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
