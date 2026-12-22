import type { Metadata } from "next";
import Link from "next/link";

import { LegalDoc, Section, List } from "@/components/legal/prose";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "What EVO TV collects, why, who it is shared with, and how to get it deleted.",
  alternates: { canonical: "/privacy" },
};

/**
 * Written against what the system actually does, not from a template.
 *
 * Every processor named here is one the code really calls: Paystack in
 * `lib/payments`, Google's Gmail API in `lib/email`, DigitalOcean for the
 * droplet, managed Postgres and Spaces, Google only when someone chooses that
 * sign-in, and Google Drive for the encrypted nightly backups that
 * `deploy/backup.sh` makes. Every category of data is a column that exists.
 *
 * The "Signing in with Google" section (#google) is the disclosure Google's API
 * Services User Data Policy asks for, and the home page links to it. It names
 * what Better Auth's Google provider actually asks for (openid, email, profile:
 * `lib/auth/index.ts` sets no other scope) and what the `account` row keeps.
 *
 * A policy that lists things we do not collect, or omits things we do, is worse
 * than having none: it is a statement of fact that happens to be false, and it
 * is the one page a regulator reads first.
 *
 * If a processor is added or dropped, this page changes in the same commit.
 */
export default function PrivacyPage() {
  return (
    <LegalDoc
      title="Privacy Policy"
      updated="3 December 2026"
      summary="EVO TV is operated from Lagos, Nigeria. This explains what we collect, why, who we share it with, and how to make us delete it. It covers evotv.co, app.evotv.co and the EVO TV mobile apps."
    >
      <Section heading="Who we are">
        <p>
          EVO TV is a streaming service for esports, anime and lifestyle
          programming. For the purposes of the Nigeria Data Protection Act 2023,
          we are the data controller for the information described here.
        </p>
        <p>
          Questions, requests or complaints:{" "}
          <a
            href="mailto:info@evotv.co"
            className="text-[var(--brand)] underline underline-offset-4"
          >
            info@evotv.co
          </a>
        </p>
      </Section>

      <Section heading="What we collect">
        <p>When you create an account:</p>
        <List
          items={[
            "Your email address and name. Both are required to have an account.",
            "A handle, profile picture, short bio and country, if you choose to add them.",
            "A password, stored only as a hash. We cannot read it, and neither can anyone who obtains the database.",
          ]}
        />
        <p>When you use the service:</p>
        <List
          items={[
            "What you watch and roughly for how long, recorded as one row per minute of viewing. This is how live viewer counts work and how we know which programmes people actually watch.",
            "Messages you send in chat, and polls you vote in.",
            "Things you follow, like, add to a watchlist, or leave part-watched.",
            "Orders you place, including the delivery address you enter.",
            "Your IP address. It is stored as a one-way hash for anonymous viewer counting, and in full on the session record, so that you can see and revoke your own sign-ins.",
            "An approximate country, worked out from that IP address. We use it for one thing: to show prices in your own currency instead of Nigerian naira. It is an estimate, it is not a street address, and it is never sold or shared.",
          ]}
        />
        <p>
          Your time zone is read from your browser rather than your address,
          which is both more accurate and less intrusive: it is how times on the
          schedule appear in your own clock instead of ours.
        </p>
        <p>
          We do not track your movements, we do not buy data about you from
          anyone, and we do not run advertising or analytics trackers belonging
          to third parties. Ads on EVO TV are served by EVO TV.
        </p>
      </Section>

      <Section heading="Signing in with Google" id="google">
        <p>
          Signing in with Google is optional. If you choose it, Google shares
          three things with EVO TV: your name, your email address and your
          profile picture. Google also gives us a sign-in token, which proves
          the account is yours.
        </p>
        <p>
          We use them to create your EVO TV account and to sign you in. Your
          name and picture become your account&apos;s name and picture. That is
          the only use.
        </p>
        <List
          items={[
            "We do not ask for, and cannot see, your Gmail, Google Drive, contacts, calendar, photos or anything else in your Google account.",
            "We do not sell this information, use it for advertising, or pass it to anyone outside the processors listed below.",
            "We do not use it to train artificial intelligence. Nothing on EVO TV uses it, or any Google service, to generate images, video or intimate imagery of anyone.",
          ]}
        />
        <p>
          It is stored with your account on our servers in Frankfurt and
          deleted when you delete your account. You can also remove EVO
          TV&apos;s access from your Google account at any time, at{" "}
          <a
            href="https://myaccount.google.com/permissions"
            className="text-[var(--brand)] underline underline-offset-4"
          >
            myaccount.google.com/permissions
          </a>
          .
        </p>
        <p>
          EVO TV&apos;s use of information received from Google APIs adheres
          to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="text-[var(--brand)] underline underline-offset-4"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </Section>

      <Section heading="Why we are allowed to hold it">
        <List
          items={[
            <>
              <strong className="text-[var(--paper)]">
                To provide the service.
              </strong>{" "}
              An account, a viewing history and an order cannot exist without the
              data that describes them. This is contractual necessity.
            </>,
            <>
              <strong className="text-[var(--paper)]">
                To keep it working and safe.
              </strong>{" "}
              Session records, moderation and abuse handling rest on our
              legitimate interest in a service that functions and is not hostile
              to use.
            </>,
            <>
              <strong className="text-[var(--paper)]">Because you asked.</strong>{" "}
              Marketing email is consent, given by opting in and withdrawn by
              unsubscribing. Nothing else depends on that consent.
            </>,
            <>
              <strong className="text-[var(--paper)]">
                Because the law requires it.
              </strong>{" "}
              Payment and order records are kept for the period tax and consumer
              law demands, even after an account is closed.
            </>,
          ]}
        />
      </Section>

      <Section heading="Who else touches it">
        <p>
          We use a small number of processors. Each gets only what it needs to do
          its job, and none may use your data for their own purposes.
        </p>
        <List
          items={[
            <>
              <strong className="text-[var(--paper)]">DigitalOcean</strong> hosts
              the service, the database and uploaded files, in Frankfurt,
              Germany.
            </>,
            <>
              <strong className="text-[var(--paper)]">Paystack</strong> processes
              payments. Card details go to Paystack directly and never reach our
              servers, so we never hold them. If you leave automatic renewal on,
              Paystack keeps the card to charge it each month.
            </>,
            <>
              <strong className="text-[var(--paper)]">Google</strong> delivers
              transactional email such as sign-in codes and receipts, sent from
              our Gmail account.
            </>,
            <>
              <strong className="text-[var(--paper)]">Google</strong> also
              signs you in, if you choose that, as described under{" "}
              <a
                href="#google"
                className="text-[var(--brand)] underline underline-offset-4"
              >
                Signing in with Google
              </a>
              .
            </>,
            <>
              <strong className="text-[var(--paper)]">Google Drive</strong>{" "}
              keeps our nightly backups. They are encrypted on our servers
              before they leave, with a key Google does not have, so Google
              cannot read them.
            </>,
            <>
              <strong className="text-[var(--paper)]">Cloudflare</strong> may
              deliver video when a broadcast is served from its network.
            </>,
          ]}
        />
        <p>
          We do not sell your data. We will not share it with anyone else unless
          you ask us to, or unless a valid legal order requires it, in which case
          we will tell you where we are permitted to.
        </p>
      </Section>

      <Section heading="Where it is stored">
        <p>
          Our servers are in Frankfurt, Germany, so data about Nigerian users
          leaves Nigeria. Those transfers rest on the safeguards the Nigeria Data
          Protection Act 2023 provides for countries with adequate protection,
          and our processors are bound by contract to the standards we hold
          ourselves to.
        </p>
        <p>
          Encrypted backups of the database are kept in Google Drive, in
          Google&apos;s data centres, which may be outside Germany. They cannot
          be read without a key that Google does not hold.
        </p>
      </Section>

      <Section heading="How long we keep it">
        <List
          items={[
            "Your account and profile: until you delete the account.",
            "Viewing records: 24 months, after which they become counts that identify nobody.",
            "Chat messages: 12 months, or until the stream they belong to is deleted.",
            "Orders and payment records: 7 years, because tax law requires it.",
            "Sign-in sessions: in a browser, 3 hours from last use. In the app, 7 days from last use. Either way, immediately when you sign out.",
            "Backups: each nightly backup is deleted after 30 days, so anything deleted from the service is gone from the backups within 30 days.",
          ]}
        />
      </Section>

      <Section heading="Your rights">
        <p>
          Under the Nigeria Data Protection Act 2023 you may ask us for a copy of
          your data, correct anything wrong, delete your account and its data,
          object to a particular use, or withdraw consent you have given.
        </p>
        <p>
          Most of it you can do yourself in{" "}
          <Link
            href="/settings"
            className="text-[var(--brand)] underline underline-offset-4"
          >
            Settings
          </Link>
          . For anything else, email{" "}
          <a
            href="mailto:info@evotv.co"
            className="text-[var(--brand)] underline underline-offset-4"
          >
            info@evotv.co
          </a>{" "}
          and we will respond within 30 days. If we get it wrong, you can
          complain to the Nigeria Data Protection Commission.
        </p>
      </Section>

      <Section heading="Cookies">
        <p>
          We use cookies to keep you signed in and to remember which interface
          your account should see. That is all they do. There are no advertising
          cookies and no third-party tracking on this site, which is why you are
          not being asked to dismiss a consent banner.
        </p>
      </Section>

      <Section heading="Children">
        <p>
          EVO TV is not intended for children under 13, and we do not knowingly
          collect their data. Some programming carries an age rating and is
          restricted accordingly. If you believe a child has given us their
          information, email us and we will remove it.
        </p>
      </Section>

      <Section heading="How this was built">
        <p>
          Parts of EVO TV, the website and the apps, were built with the help of
          AI coding tools. A person reviewed and approved what shipped, and the
          decisions about what the service does are ours.
        </p>
        <p>
          AI is not used to make decisions about you. Nothing here profiles you,
          scores you, or decides automatically what you may access.
        </p>
      </Section>

      <Section heading="Changes">
        <p>
          If this policy changes in a way that affects you, we will email you
          before it takes effect, rather than quietly changing the date at the
          top.
        </p>
      </Section>
    </LegalDoc>
  );
}
