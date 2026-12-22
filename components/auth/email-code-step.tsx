"use client";

import * as React from "react";

import { Loader2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { useAuth } from "@/components/providers";
import { maskEmail } from "@/lib/auth/mask-email";
import { signInErrorMessage } from "@/lib/auth/sign-in-errors";

const RESEND_COOLDOWN = 30;

/** The last step of creating an account: the 6 digit code from the email. */
export function EmailCodeStep({
  email,
  country,
  onVerified,
  onChangeEmail,
}: {
  email: string;
  country?: string;
  onVerified: () => void;
  onChangeEmail: () => void;
}) {
  const { verifyEmailCode, resendEmailCode } = useAuth();
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [cooldown, setCooldown] = React.useState(RESEND_COOLDOWN);

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await verifyEmailCode(email, code, country);
      if (!result.error) {
        // Stays busy while the next page loads.
        onVerified();
        return;
      }
      setError(signInErrorMessage(result));
    } catch {
      setError(signInErrorMessage({}));
    }
    setBusy(false);
  }

  async function resend() {
    setError(null);
    setNotice(null);
    setCooldown(RESEND_COOLDOWN);
    const result = await resendEmailCode(email).catch(() => ({ error: "failed", code: undefined }));
    if (result.error) {
      setCooldown(0);
      setError(signInErrorMessage(result));
      return;
    }
    setCode("");
    setNotice("A new code is on its way.");
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex min-h-[calc(100svh-12rem)] flex-col justify-between gap-8 sm:min-h-0"
      noValidate
    >
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Enter your code</h1>
        <p className="text-sm text-muted-foreground">
          We sent a 6 digit code to{" "}
          <span className="font-semibold break-all text-foreground">{maskEmail(email)}</span>. It
          expires in 10 minutes.
        </p>
      </div>

      <div className="space-y-4">
        <InputOTP
          maxLength={6}
          value={code}
          autoFocus
          aria-label="6 digit code"
          pasteTransformer={(pasted) => pasted.replace(/\D/g, "")}
          onChange={(v) => {
            setCode(v.replace(/\D/g, ""));
            setError(null);
          }}
          containerClassName="justify-center gap-2"
        >
          <InputOTPGroup className="gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot
                key={i}
                index={i}
                className="h-12 w-11 rounded-lg border-0 bg-muted text-lg font-semibold text-foreground shadow-none first:rounded-lg first:border-0 last:rounded-lg data-[active=true]:ring-sky-500/60"
              />
            ))}
          </InputOTPGroup>
        </InputOTP>

        {error ? (
          <p className="text-center text-sm text-red-400" role="alert">
            {error}
          </p>
        ) : notice ? (
          <p className="text-center text-sm text-muted-foreground" role="status">
            {notice}
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={busy || code.length !== 6}
          className="h-12 w-full rounded-xl bg-sky-500 text-base font-semibold text-ink hover:bg-sky-400"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {busy ? "Checking..." : "Verify and continue"}
        </Button>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={resend}
            disabled={busy || cooldown > 0}
            className="h-12 rounded-xl"
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onChangeEmail}
            disabled={busy}
            className="h-12 rounded-xl"
          >
            Use a different email
          </Button>
        </div>
      </div>
    </form>
  );
}
