import Link from "next/link";

/**
 * What an account is for, and what signing in with Google hands us.
 *
 * Google's brand review reads the home page for two things: what the app does,
 * and how it uses Google user data. It rejected EVO TV on 3 December 2026 for
 * not making that clear enough ("update your home page to clearly outline your
 * application's purpose and ensure it does not use Google APIs for AI NCII").
 * So the page says it in plain words and links to the two places that commit
 * to it: /privacy#google and /terms#google.
 *
 * Every claim here is checked against the code. The Google provider in
 * `lib/auth/index.ts` asks for openid, email and profile and nothing else;
 * chat, follows, the watchlist and reminders all exist and all need an account.
 * If either changes, this copy changes with it.
 */
export default function AccountSection() {
  return (
    <section className="relative">
      <div className="mx-auto grid max-w-[92rem] gap-10 px-5 py-20 sm:px-10 sm:py-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-20">
        <h2 className="landing-display text-[clamp(2.2rem,6vw,4.2rem)] leading-[1.02]">
          Your EVO TV account
        </h2>

        <div className="max-w-[60ch] space-y-5 text-[1.05rem] leading-relaxed text-[var(--paper-dim)]">
          <p>
            An account lets you chat during broadcasts, follow shows, keep a
            watchlist and get a reminder before something you care about
            starts. Sign up with an email address and a password, or sign in
            with Google.
          </p>
          <p>
            If you sign in with Google, Google shares your name, email address
            and profile picture with EVO TV. We use them to create your account
            and sign you in, and for nothing else. We never see your Gmail,
            Drive or contacts, we never sell what Google shares, and we never
            use it, or any Google service, to train AI or to generate images,
            video or intimate imagery of anyone.
          </p>
          <p className="flex flex-wrap gap-x-6 gap-y-2 text-[var(--paper)]">
            <Link
              href="/privacy#google"
              className="text-[var(--brand)] underline underline-offset-4"
            >
              How we handle Google data
            </Link>
            <Link
              href="/terms#google"
              className="text-[var(--brand)] underline underline-offset-4"
            >
              Terms of Service
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}
