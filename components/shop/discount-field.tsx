"use client";

import * as React from "react";

import { Tag } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useCartQuote } from "./use-cart-quote";

export function DiscountField({ cart }: { cart: ReturnType<typeof useCartQuote> }) {
  const [typed, setTyped] = React.useState("");
  const applied = cart.quote?.discountCode;

  if (applied) {
    return (
      <div className="mt-4 flex min-h-11 items-center justify-between gap-3 rounded-xl bg-background px-3">
        <span className="text-sm text-foreground">Code {applied} applied</span>
        <Button variant="ghost" className="min-h-11" onClick={() => cart.apply("")}>
          Remove
        </Button>
      </div>
    );
  }

  return (
    <form
      className="mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.trim()) cart.apply(typed);
      }}
    >
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Tag className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Discount code"
            placeholder="Discount code"
            autoCapitalize="characters"
            maxLength={32}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="h-11 pl-9"
          />
        </div>
        <Button type="submit" variant="secondary" className="h-11" disabled={cart.checking || !typed.trim()}>
          Apply
        </Button>
      </div>
      {cart.refusal ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {cart.refusal}
        </p>
      ) : null}
    </form>
  );
}
