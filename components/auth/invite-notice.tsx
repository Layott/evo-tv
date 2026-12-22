"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth/client";

const FAILED = "We could not check your invitation. Open the link again.";

/** What an invitation link says on the sign-in screen. Reads `?invite=` and nothing else. */
export function InviteNotice() {
  const token = useSearchParams().get("invite");
  const [message, setMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!token) return;
    // The token is a key to a role: keep it out of history and referrers.
    const url = new URL(window.location.href);
    url.searchParams.delete("invite");
    window.history.replaceState(window.history.state, "", url);

    void fetch("/api/account/invitation", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then((res) => res.json())
      .then(async (json) => {
        setMessage(json?.data?.message ?? json?.message ?? FAILED);
        if (json?.data?.accepted) {
          await authClient.getSession({ query: { disableCookieCache: true } });
        }
      })
      .catch(() => setMessage(FAILED));
  }, [token]);

  if (!message) return null;
  return (
    <p role="status" className="mb-6 rounded-xl bg-muted/60 px-4 py-3 text-sm text-foreground">
      {message}
    </p>
  );
}
