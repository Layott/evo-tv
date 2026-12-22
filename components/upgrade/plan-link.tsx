"use client";

import Link from "next/link";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { accountIncludes, type TierId } from "@/lib/plans/model";

/**
 * The buy controls on /upgrade. An account that already carries the plan (staff,
 * comped) is told so instead of being offered it for money.
 */
export function BuyButton({ tier, label }: { tier: TierId; label: string }) {
  const { includedTier } = useAuth();
  if (accountIncludes(includedTier, tier)) {
    return <p className="mt-5 text-sm text-muted-foreground">Your account already includes this.</p>;
  }
  return (
    <Button
      asChild
      className="mt-5 h-12 w-full bg-sky-500 text-base font-semibold text-ink hover:bg-sky-400 sm:w-auto sm:px-8"
    >
      <Link href={`/checkout?plan=${tier}`}>{label}</Link>
    </Button>
  );
}

export function PlanLink({ tier, label }: { tier: TierId; label: string }) {
  const { includedTier } = useAuth();
  if (accountIncludes(includedTier, tier)) return null;
  return (
    <Link
      href={`/checkout?plan=${tier}`}
      className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-sky-300 hover:text-sky-200"
    >
      {label}
    </Link>
  );
}
