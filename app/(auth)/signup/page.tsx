import { SignInScreen } from "@/components/auth/sign-in-screen";

/**
 * /login and /signup are the same screen (R92). `next` is read here rather than
 * in the browser so the buttons are in the HTML the server sends.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return <SignInScreen next={typeof next === "string" ? next : undefined} />;
}
