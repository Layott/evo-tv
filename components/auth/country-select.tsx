"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const AFRICAN_COUNTRIES = [
  { code: "NG", name: "Nigeria" },
  { code: "GH", name: "Ghana" },
  { code: "KE", name: "Kenya" },
  { code: "ZA", name: "South Africa" },
  { code: "EG", name: "Egypt" },
  { code: "MA", name: "Morocco" },
  { code: "SN", name: "Senegal" },
  { code: "CI", name: "Côte d'Ivoire" },
  { code: "CM", name: "Cameroon" },
  { code: "TZ", name: "Tanzania" },
  { code: "ET", name: "Ethiopia" },
  { code: "UG", name: "Uganda" },
  { code: "RW", name: "Rwanda" },
] as const;

export type CountryCode = (typeof AFRICAN_COUNTRIES)[number]["code"];

export function CountrySelect({
  value,
  onValueChange,
  id,
  "aria-invalid": ariaInvalid,
  className,
}: {
  value: string;
  onValueChange: (v: string) => void;
  id?: string;
  "aria-invalid"?: boolean;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger
        id={id}
        aria-invalid={ariaInvalid}
        className={cn("w-full border-border bg-card/50 text-foreground", className)}
      >
        <SelectValue placeholder="Select country" />
      </SelectTrigger>
      <SelectContent>
        {AFRICAN_COUNTRIES.map((c) => (
          <SelectItem key={c.code} value={c.code}>
            <span className="text-xs font-mono text-muted-foreground">{c.code}</span>
            <span>{c.name}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
