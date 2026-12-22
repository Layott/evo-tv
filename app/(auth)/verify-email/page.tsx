import { redirect } from "next/navigation";
import { safeNext } from "@/lib/auth/safe-next";

/**
 * Old links land in the sign-in screen, whose code step is the one place a code
 * is entered. It is reached with the password, so a code mailed to somebody who
 * did not sign up cannot be used to finish another person's account.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const safe = safeNext(typeof next === "string" ? next : null);
  redirect(safe ? `/login?next=${encodeURIComponent(safe)}` : "/login");
}
