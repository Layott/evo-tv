"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { quoteCart, type QuoteLine } from "@/lib/client";
import { getDiscountCode, setDiscountCode } from "./cart-store";

/**
 * The cart's cost as the server works it out, with the code the buyer typed.
 * A refused code leaves the plain totals on screen and says why.
 */
export function useCartQuote(lines: QuoteLine[]) {
  const [code, setCode] = React.useState("");
  React.useEffect(() => setCode(getDiscountCode()), []);
  const items = lines.map(({ productId, variantId, qty }) => ({ productId, variantId, qty }));

  const query = useQuery({
    queryKey: ["cart-quote", items, code],
    enabled: items.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    queryFn: async () => {
      const asked = await quoteCart(items, code || undefined);
      if (asked.ok) return { quote: asked.quote, refusal: null };
      const plain = code ? await quoteCart(items) : asked;
      if (!plain.ok) throw new Error(plain.message);
      return { quote: plain.quote, refusal: asked.message };
    },
  });

  const apply = React.useCallback(
    (typed: string) => {
      const next = typed.trim().toUpperCase();
      setDiscountCode(next);
      // The same code typed again is asked again.
      if (next === code) void query.refetch();
      else setCode(next);
    },
    [code, query],
  );

  return {
    quote: query.data?.quote ?? null,
    refusal: code ? (query.data?.refusal ?? null) : null,
    error: query.error?.message ?? null,
    checking: query.isFetching,
    code,
    apply,
  };
}
