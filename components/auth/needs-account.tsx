"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAuth } from "@/components/providers";
import { cn } from "@/lib/utils";

/**
 * A control only an account can use (R26). Signed out, `action` turns it into a
 * way in ("Sign in to follow"); without `action` nothing is drawn. Nothing is
 * decided until the session has resolved.
 */
export function NeedsAccount({
  action,
  className,
  children,
}: {
  action?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { user, ready } = useAuth();
  const pathname = usePathname();
  if (!ready) return null;
  if (user) return <>{children}</>;
  if (!action) return null;
  return (
    <Link
      href={`/login?next=${encodeURIComponent(pathname)}`}
      className={cn(
        "inline-flex h-11 w-fit shrink-0 items-center whitespace-nowrap rounded-md bg-muted px-4 text-sm font-semibold text-foreground hover:bg-accent",
        className,
      )}
    >
      Sign in to {action}
    </Link>
  );
}
