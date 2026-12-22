"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { z } from "zod";

import { Eye, EyeOff, Loader2, Mail } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/components/providers";
import { CountrySelect } from "@/components/auth/country-select";
import { EmailCodeStep } from "@/components/auth/email-code-step";
import { FieldWrapper, TextField } from "@/components/auth/form-field";
import { LastUsed } from "@/components/auth/last-used";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { PasswordStrengthMeter } from "@/components/auth/password-strength";
import { prepareBotCheck } from "@/lib/bot-check/client";
import { readLastMethod, rememberMethod, type SignInMethod } from "@/lib/auth/last-method";
import { safeNext } from "@/lib/auth/safe-next";
import { signInErrorMessage } from "@/lib/auth/sign-in-errors";

const emailSchema = z.string().trim().email("Enter a valid email");

const passwordSchema = z.object({
  password: z.string().min(8, "Password must be at least 8 characters"),
});

const createSchema = z
  .object({
    handle: z
      .string()
      .min(3, "Handle must be at least 3 characters")
      .max(20, "Handle must be 20 characters or fewer")
      .regex(/^[a-zA-Z0-9_]+$/, "Letters, numbers, and underscores only"),
    password: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string(),
    country: z.string().min(2, "Select a country"),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: signInErrorMessage({ code: "TERMS_REQUIRED" }) }),
    }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

/** `start` shows the two buttons; the rest happen under them on this screen. */
type Step = "start" | "email" | "password" | "create" | "code";

const FIELD = "h-12 border-0 bg-muted/60";
const PRIMARY =
  "h-12 w-full rounded-xl bg-sky-500 text-base font-semibold text-ink hover:bg-sky-400";

/**
 * Says why somebody is looking at a sign-in page they did not ask for.
 *
 * The API drops `evotv_signed_out` when it ends a session for inactivity.
 * Without this the site just forgets you between visits, which reads as a bug
 * rather than as the thing protecting your account on a shared machine.
 */
function useIdleSignOutNotice(): boolean {
  const [idle, setIdle] = React.useState(false);
  React.useEffect(() => {
    if (!document.cookie.split("; ").includes("evotv_signed_out=idle")) return;
    setIdle(true);
    document.cookie = "evotv_signed_out=; path=/; max-age=0";
  }, []);
  return idle;
}

/** The one sign-in screen (R92), rendered by both /login and /signup. */
export function SignInScreen({ next: rawNext }: { next?: string }) {
  const router = useRouter();
  const next = safeNext(rawNext);
  const { signIn, signUp } = useAuth();
  const signedOutForIdle = useIdleSignOutNotice();

  const [lastUsed, setLastUsed] = React.useState<SignInMethod | null>(null);
  React.useEffect(() => setLastUsed(readLastMethod()), []);

  const [step, setStep] = React.useState<Step>("start");
  const [busy, setBusy] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [handle, setHandle] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [country, setCountry] = React.useState("NG");
  const [acceptTerms, setAcceptTerms] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);

  // Fetch the bot check's challenge as soon as creating an account is on screen (R68).
  React.useEffect(() => {
    if (step === "create") prepareBotCheck();
  }, [step]);

  function valid(schema: z.ZodTypeAny, values: unknown): boolean {
    const result = schema.safeParse(values);
    if (result.success) {
      setErrors({});
      return true;
    }
    const found: Record<string, string> = {};
    for (const issue of result.error.issues) {
      found[String(issue.path[0] ?? "email")] ??= issue.message;
    }
    setErrors(found);
    return false;
  }

  async function checkEmail() {
    if (!valid(emailSchema, email)) return;
    const res = await fetch("/api/account/email-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.trim() }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.data) {
      setFormError(signInErrorMessage({ code: json?.code, status: res.status }));
      return;
    }
    setStep(json.data.exists ? "password" : "create");
  }

  /** True once signed in: the button stays busy while the next page loads. */
  async function doSignIn(): Promise<boolean> {
    if (!valid(passwordSchema, { password })) return false;
    const result = await signIn(email.trim(), password);
    if (result.code === "EMAIL_NOT_VERIFIED") {
      // The server has just sent a code.
      setStep("code");
      return false;
    }
    if (result.error) {
      setFormError(signInErrorMessage(result));
      return false;
    }
    rememberMethod("email");
    toast.success("Welcome back to EVO TV");
    router.push(next ?? "/home");
    return true;
  }

  async function createAccount(): Promise<boolean> {
    if (!valid(createSchema, { handle, password, confirmPassword, country, acceptTerms })) return false;
    const result = await signUp({ email: email.trim(), password, name: handle, country });
    if (result.error) {
      // Made in another tab or on another device since we asked.
      if (result.code?.startsWith("USER_ALREADY_EXISTS")) setStep("password");
      setFormError(signInErrorMessage(result));
      return false;
    }
    setStep("code");
    return false;
  }

  async function onVerified() {
    rememberMethod("email");
    toast.success("Email verified");
    if (next) return router.push(next);
    // Somebody who only had to verify may have finished onboarding long ago.
    const me = await fetch("/api/users/me", { credentials: "include" })
      .then((res) => res.json())
      .catch(() => null);
    router.push(me?.user?.onboardedAt ? "/home" : "/onboarding");
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setFormError(null);
    let leaving = false;
    try {
      if (step === "password") leaving = await doSignIn();
      else if (step === "create") leaving = await createAccount();
      else await checkEmail();
    } catch {
      setFormError(signInErrorMessage({}));
    } finally {
      if (!leaving) setBusy(false);
    }
  }

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword((s) => !s)}
      className="absolute bottom-0.5 right-0.5 flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground"
      aria-label={showPassword ? "Hide password" : "Show password"}
    >
      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
    </button>
  );

  const submitLabel = busy
    ? "Checking..."
    : step === "password"
      ? "Sign in"
      : step === "create"
        ? "Create account"
        : "Continue";

  if (step === "code") {
    return (
      <EmailCodeStep
        email={email.trim()}
        onVerified={onVerified}
        onChangeEmail={() => {
          setEmail("");
          setPassword("");
          setConfirmPassword("");
          setCountry("NG");
          setFormError(null);
          setStep("email");
        }}
      />
    );
  }

  return (
    // On a phone the heading sits at the top and the buttons at the bottom, in
    // thumb reach.
    <div className="flex min-h-[calc(100svh-12rem)] flex-col justify-between gap-8 sm:min-h-0">
      <div className="space-y-4">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Sign in or create your account
          </h1>
          <p className="text-sm text-muted-foreground">
            Follow your teams, catch live matches and join the chat.
          </p>
        </div>

        {signedOutForIdle ? (
          <div className="rounded-xl bg-muted/60 px-4 py-3" role="status">
            <p className="text-sm text-foreground">
              You were signed out after 3 hours without activity.
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              This keeps your account closed if you leave a shared computer.
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        <OAuthButtons callbackURL={next ?? "/home"} lastUsed={lastUsed === "google"} />

        {step === "start" ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setStep("email")}
            className="h-12 w-full gap-3 rounded-xl text-base font-semibold"
          >
            <Mail className="size-5" />
            Continue with email
            {lastUsed === "email" ? <LastUsed /> : null}
          </Button>
        ) : (
          <form
            onSubmit={onSubmit}
            onFocus={() => {
              if (step === "create") prepareBotCheck();
            }}
            className="space-y-4 pt-2"
            noValidate
          >
            <TextField
              id="email"
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              autoFocus
              className={FIELD}
              value={email}
              readOnly={busy}
              onChange={(e) => {
                setEmail(e.target.value);
                setFormError(null);
                // A different address needs asking about again.
                if (step !== "email") setStep("email");
              }}
              error={errors.email}
            />

            {step === "create" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  No account uses this email yet. Create one below.
                </p>
                <TextField
                  id="handle"
                  label="Handle"
                  autoComplete="username"
                  placeholder="evopro"
                  hint="3-20 characters, letters, numbers, underscores."
                  autoFocus
                  className={FIELD}
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  error={errors.handle}
                />
              </>
            ) : null}

            {step === "password" || step === "create" ? (
              <div className="space-y-1.5">
                <div className="relative">
                  <TextField
                    id="password"
                    label="Password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={step === "create" ? "new-password" : "current-password"}
                    autoFocus={step === "password"}
                    className={`${FIELD} pr-12`}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setFormError(null);
                    }}
                  />
                  {passwordToggle}
                </div>
                {errors.password ? (
                  <p className="text-xs text-red-400" role="alert">
                    {errors.password}
                  </p>
                ) : null}
                {step === "create" ? (
                  <PasswordStrengthMeter password={password} className="pt-1" />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href="/forgot-password"
                      className="py-2 text-sm font-medium text-sky-400 hover:text-sky-300"
                    >
                      Forgot password?
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      Joined with Google? Use the button above.
                    </span>
                  </div>
                )}
              </div>
            ) : null}

            {step === "create" ? (
              <>
                <TextField
                  id="confirmPassword"
                  label="Confirm password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  className={FIELD}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  error={errors.confirmPassword}
                />
                <FieldWrapper id="country" label="Country" error={errors.country}>
                  <CountrySelect
                    id="country"
                    value={country}
                    onValueChange={setCountry}
                    aria-invalid={!!errors.country || undefined}
                    className="border-0 bg-muted/60 data-[size=default]:h-12"
                  />
                </FieldWrapper>
                <div>
                  <div className="flex items-center gap-3">
                    <Checkbox
                      id="acceptTerms"
                      checked={acceptTerms}
                      onCheckedChange={(c) => setAcceptTerms(c === true)}
                      className="size-5 border-0 bg-muted data-[state=checked]:bg-sky-500"
                      aria-invalid={!!errors.acceptTerms || undefined}
                    />
                    <Label htmlFor="acceptTerms" className="py-3 text-sm text-muted-foreground">
                      I accept the Terms and Privacy Policy
                    </Label>
                  </div>
                  {errors.acceptTerms ? (
                    <p className="text-xs text-red-400" role="alert">
                      {errors.acceptTerms}
                    </p>
                  ) : null}
                </div>
              </>
            ) : null}

            {formError ? (
              <p className="text-sm text-red-400" role="alert">
                {formError}
              </p>
            ) : null}

            <Button type="submit" disabled={busy} className={PRIMARY}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {submitLabel}
              {!busy && step !== "create" && lastUsed === "email" ? <LastUsed /> : null}
            </Button>
          </form>
        )}

        <p className="pt-1 text-center text-xs text-muted-foreground">
          <Link href="/terms" className="inline-block px-2 py-2 underline hover:text-foreground">
            Terms
          </Link>
          <Link href="/privacy" className="inline-block px-2 py-2 underline hover:text-foreground">
            Privacy
          </Link>
        </p>
      </div>
    </div>
  );
}
