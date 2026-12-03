import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Email has one door: `sendEmail` from `@/lib/email`. This checker fails the
 * build when anything sends around it, and when Resend comes back.
 *
 * Why it exists: on 30 November 2026 the contact form, the waitlist and order
 * receipts were found calling the SMTP transport directly while sign-in codes
 * went through `sendEmail`, so a transport added to one path silently missed
 * the other. Separately, Resend had been refused by the owner in June and was
 * back in the code by August. Both are the same fault: a second way in.
 */

const ROOT = path.resolve(__dirname, "../..");
const SCAN_DIRS = ["app", "lib", "components", "db", "scripts", "workers", "hooks"];
const CODE = /\.(ts|tsx|js|mjs|cjs)$/;

/** Files allowed to touch a transport directly, each with its reason. */
const TRANSPORT_OWNERS: Record<string, string> = {
  "lib/email/send.ts": "the one door itself",
  "lib/email/gmail.ts": "the Gmail transport",
  "lib/email/smtp.ts": "the SMTP transport",
  "scripts/gmail-authorize.ts": "mints the Gmail credential and test-sends with it before it is stored",
};

interface SourceFile {
  path: string;
  content: string;
}

const IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;

export function findEmailDoorViolations(files: SourceFile[], packageJson: string): string[] {
  const out: string[] = [];
  const deps = JSON.parse(packageJson) as Record<string, Record<string, string> | undefined>;
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (deps[field]?.resend) out.push(`package.json: "resend" in ${field} (the owner refused Resend)`);
  }

  for (const file of files) {
    const owner = file.path in TRANSPORT_OWNERS;
    for (const match of file.content.matchAll(IMPORT)) {
      const spec = match[1];
      if (spec === "resend" || spec.startsWith("resend/")) {
        out.push(`${file.path}: imports "${spec}" (the owner refused Resend)`);
      }
      if (owner) continue;
      if (spec === "nodemailer") out.push(`${file.path}: imports nodemailer; send through sendEmail`);
      if (/(^|\/)email\/(gmail|smtp)$/.test(spec)) {
        out.push(`${file.path}: imports the transport "${spec}"; send through sendEmail`);
      }
    }
    if (!owner && file.content.includes("gmail.googleapis.com")) {
      out.push(`${file.path}: calls the Gmail API directly; send through sendEmail`);
    }
  }
  return out;
}

function walk(dir: string, rel: string, acc: SourceFile[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const abs = path.join(dir, entry.name);
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(abs, relPath, acc);
    else if (CODE.test(entry.name)) acc.push({ path: relPath, content: fs.readFileSync(abs, "utf8") });
  }
}

function realTree(): SourceFile[] {
  const files: SourceFile[] = [];
  for (const d of SCAN_DIRS) walk(path.join(ROOT, d), d, files);
  return files;
}

const CLEAN_PKG = JSON.stringify({ dependencies: { nodemailer: "^8" } });

describe("email one door: the checker catches what it should (fixtures)", () => {
  it("flags a route importing the SMTP transport", () => {
    const v = findEmailDoorViolations(
      [{ path: "app/api/contact/route.ts", content: 'import { sendViaSmtp } from "@/lib/email/smtp";' }],
      CLEAN_PKG,
    );
    expect(v).toEqual([expect.stringContaining("app/api/contact/route.ts: imports the transport")]);
  });

  it("flags nodemailer, a direct Gmail API call, and a relative transport import", () => {
    const v = findEmailDoorViolations(
      [
        { path: "lib/notify.ts", content: "import nodemailer from 'nodemailer';" },
        { path: "lib/other.ts", content: 'await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")' },
        { path: "app/api/x/route.ts", content: 'const m = await import("../../../lib/email/gmail");' },
      ],
      CLEAN_PKG,
    );
    expect(v).toHaveLength(3);
  });

  it("flags Resend anywhere, including inside lib/email, and in package.json", () => {
    const v = findEmailDoorViolations(
      [{ path: "lib/email/send.ts", content: 'import { Resend } from "resend";' }],
      JSON.stringify({ dependencies: { resend: "^6" } }),
    );
    expect(v).toHaveLength(2);
  });

  it("passes the transport owners and routes that use the door", () => {
    const v = findEmailDoorViolations(
      [
        { path: "lib/email/smtp.ts", content: 'import nodemailer from "nodemailer";' },
        { path: "lib/email/send.ts", content: 'import { sendViaGmail } from "./gmail";' },
        { path: "app/api/contact/route.ts", content: 'import { sendEmail } from "@/lib/email";' },
        { path: "lib/auth/index.ts", content: 'import { sendEmail } from "@/lib/email/send";' },
      ],
      CLEAN_PKG,
    );
    expect(v).toEqual([]);
  });
});

describe("email one door: the real tree", () => {
  it("has no file sending around sendEmail, and no Resend", () => {
    const files = realTree();
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.path === "lib/email/send.ts")).toBe(true);
    const violations = findEmailDoorViolations(files, fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(violations).toEqual([]);
  });

  it("every transport owner listed still exists", () => {
    for (const p of Object.keys(TRANSPORT_OWNERS)) {
      expect(fs.existsSync(path.join(ROOT, p)), p).toBe(true);
    }
  });
});
