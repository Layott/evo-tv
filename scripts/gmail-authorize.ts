/**
 * Mint the Gmail credentials EVO TV sends email with, once.
 *
 *   pnpm email:authorize --client <client_secret.json> [--test-to <address>] [--account <gmail>]
 *
 * <client_secret.json> is the file Google gives you for an OAuth client of type
 * "Desktop app" (Google Auth Platform > Clients > Download JSON).
 *
 * What it does:
 *   1. Opens Google in the browser, asking for "send email on your behalf" plus
 *      the account's address. Sign in as the EVO TV Gmail account.
 *   2. Catches the answer on a loopback port (127.0.0.1, never reachable from
 *      outside this machine), with PKCE and a state check.
 *   3. Swaps it for a refresh token.
 *   4. With --test-to, sends one real email through `lib/email/gmail.ts`, the same
 *      code the server runs, so a working token is proven before it is stored.
 *   5. Writes ONE line of JSON to stdout:
 *        {"client_id","client_secret","refresh_token","from"}
 *      Everything else goes to stderr. Pipe stdout straight to the server so the
 *      secrets never reach a screen:
 *        pnpm -s email:authorize --client c.json | ssh evotv \
 *          'python3 /root/setenv.py --json client_id=GMAIL_CLIENT_ID,client_secret=GMAIL_CLIENT_SECRET,refresh_token=GMAIL_REFRESH_TOKEN,from=GMAIL_FROM'
 *
 * Run it again whenever sends start failing with `invalid_grant`: Google revokes
 * the token when the Gmail password changes or the access is removed.
 *
 * The consent screen must be "In production". A "Testing" app's refresh tokens
 * expire after 7 days, and mail would stop a week later with no other warning.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { GMAIL_SEND_SCOPE, sendViaGmail } from "../lib/email/gmail";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPES = ["openid", "email", GMAIL_SEND_SCOPE];
const WAIT_MS = 5 * 60_000;

function say(line: string): void {
  process.stderr.write(`${line}\n`);
}

function fail(line: string): never {
  say(`gmail-authorize: ${line}`);
  process.exit(1);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function readClient(path: string): { clientId: string; clientSecret: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(path, "utf8"));
  } catch (err) {
    fail(`cannot read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const installed = (parsed as { installed?: { client_id?: string; client_secret?: string } })
    .installed;
  if (!installed?.client_id || !installed.client_secret) {
    fail(
      'that file is not a "Desktop app" OAuth client (no "installed" section). ' +
        "Create the client with Application type: Desktop app.",
    );
  }
  return { clientId: installed.client_id, clientSecret: installed.client_secret };
}

function openBrowser(url: string): void {
  // rundll32 rather than `cmd /c start`, which cuts the URL at the first `&`.
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    // The URL is printed as well, so a missing opener is not fatal.
  }
}

/**
 * Listen on a free loopback port for Google's redirect. Returns the redirect URI
 * at once and the authorisation code as a promise, so the URL can be built
 * before the browser is opened.
 */
async function listenForCode(
  state: string,
): Promise<{ redirectUri: string; code: Promise<string>; close: () => void }> {
  let settle!: { resolve: (code: string) => void; reject: (err: Error) => void };
  const code = new Promise<string>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/") {
      res.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get("error");
    const got = url.searchParams.get("code");
    const ok = !error && got !== null && url.searchParams.get("state") === state;
    res.writeHead(ok ? 200 : 400, { "content-type": "text/plain; charset=utf-8" });
    res.end(
      ok
        ? "EVO TV can now send email from this account. You can close this tab."
        : `Not authorised (${error ?? "state mismatch"}). Close this tab and run the script again.`,
    );
    if (ok && got) settle.resolve(got);
    else settle.reject(new Error(error ?? "state mismatch"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setTimeout(() => settle.reject(new Error("no answer from Google within 5 minutes")), WAIT_MS).unref();
  return { redirectUri, code, close: () => server.close() };
}

function emailFromIdToken(idToken: unknown): string | null {
  // Straight from Google's token endpoint over TLS, so the payload is read, not verified.
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const clientPath = arg("--client");
  if (!clientPath) fail("usage: pnpm email:authorize --client <client_secret.json> [--test-to <address>]");
  const testTo = arg("--test-to");
  const account = arg("--account");
  const { clientId, clientSecret } = readClient(clientPath);

  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(16).toString("base64url");

  const { redirectUri, code: pending, close } = await listenForCode(state);

  const auth = new URL(AUTH_URL);
  auth.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    // Forces a refresh token even when this account approved the client before.
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    ...(account ? { login_hint: account } : {}),
  }).toString();

  say("Opening Google. Sign in as the EVO TV Gmail account and allow sending email.");
  say("If Google says it has not verified this app: Advanced, then Go to EVO TV, then Continue.");
  say(`If no browser opens, visit:\n${auth.toString()}\n`);
  openBrowser(auth.toString());

  const code = await pending.catch((err: Error) => fail(err.message));
  close();

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) fail(`Google refused the code (${String(data.error ?? res.status)})`);
  const refreshToken = data.refresh_token;
  if (typeof refreshToken !== "string") {
    fail(
      "Google returned no refresh token. Remove EVO TV at myaccount.google.com/permissions " +
        "and run this again.",
    );
  }
  const granted = typeof data.scope === "string" ? data.scope.split(" ") : [];
  if (!granted.includes(GMAIL_SEND_SCOPE)) {
    fail('the "send email" permission was not granted. Run again and tick it on the consent screen.');
  }
  const address = emailFromIdToken(data.id_token);
  if (!address) fail("Google did not say which account approved; run again.");
  const from = `EVO TV <${address}>`;
  say(`Authorised: ${address}`);

  if (testTo) {
    const env = {
      ...process.env,
      GMAIL_CLIENT_ID: clientId,
      GMAIL_CLIENT_SECRET: clientSecret,
      GMAIL_REFRESH_TOKEN: refreshToken,
      GMAIL_FROM: from,
    };
    const sent = await sendViaGmail(
      {
        to: testTo,
        subject: "EVO TV mail test",
        text: "This is a test from EVO TV. If you can read it, the server can send email.",
        html: "<p>This is a test from EVO TV. If you can read it, the server can send email.</p>",
      },
      env,
    ).catch((err: Error) => fail(`test send failed: ${err.message}`));
    say(`Test email sent to ${testTo}, Gmail message id ${sent.id}.`);
  }

  process.stdout.write(
    `${JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, from })}\n`,
  );
  say("Credentials written to stdout as one JSON line.");
}

void main();
