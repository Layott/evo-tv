#!/usr/bin/env node
/**
 * role-equality-coverage: no `role === "admin"`, anywhere.
 *
 * Roles are a ladder. `role === "admin"` is false for the head admin, so every
 * such check quietly locks out the highest role on the platform. It has been
 * found and fixed one call site at a time at least six times (the admin
 * dashboard guard, stream key regeneration, chat pin, chat delete, starting a
 * poll, the admin API helper), and on 7 December 2026 ten more were still live:
 * the head admin had no Admin link in the menu, could not create a stream, close
 * a poll or read an order, and saw no chat moderation buttons. A fault found
 * that often gets a catcher, not another fix.
 *
 * Compare on the ladder or by section instead:
 *   hasMinRole(role, "admin")          lib/auth/role-catalog.ts
 *   hasCapability(role, "broadcast")   lib/auth/capabilities.ts
 *   isStaffRole(role)                  any section of the dashboard at all
 *
 * Only ladder roles with somebody above them are checked (admin, moderator and
 * the single-section staff roles). `role === "premium"` and
 * `role === "head_admin"` are left alone: nothing outranks them into the tier.
 *
 *   node scripts/role-equality-coverage.mjs              check app/ components/ lib/
 *   node scripts/role-equality-coverage.mjs --self-test  prove it fails and passes
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["app", "components", "lib"];
/** Where the ladder itself is defined, so comparing names is the job. */
const EXEMPT = new Set(["lib/auth/role-catalog.ts", "lib/auth/capabilities.ts"]);
const LADDER = "admin|moderator|support_admin|finance_admin|programmer|broadcast_op";

const ROLE_EXPR = String.raw`[\w.?]*\brole\b|[\w.?]*\buserRole\b`;
const PATTERNS = [
  new RegExp(String.raw`(?:${ROLE_EXPR})\s*[!=]==?\s*["'\`](?:${LADDER})["'\`]`, "g"),
  new RegExp(String.raw`["'\`](?:${LADDER})["'\`]\s*[!=]==?\s*(?:${ROLE_EXPR})`, "g"),
];

function stripComments(src) {
  // Keep line count so reported line numbers stay right.
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

export function findings(src) {
  const code = stripComments(src);
  const out = [];
  for (const re of PATTERNS) {
    for (const m of code.matchAll(re)) {
      const line = code.slice(0, m.index).split("\n").length;
      out.push({ line, text: m[0] });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

function walk(dir, acc) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) acc.push(p);
  }
  return acc;
}

function selfTest() {
  const bad = [
    'if (role === "admin") {}',
    'if (user.role !== "moderator") return;',
    'const a = profile?.role == "admin";',
    'if ("admin" === role) {}',
  ];
  const good = [
    'if (hasMinRole(role, "admin")) {}',
    'if (role === "premium") {}',
    'if (role === "head_admin") {}',
    '// if (role === "admin") was the old test',
    '/* role !== "admin" is false for a head admin */',
    'const label = "role === \\"admin\\" is wrong";',
  ];
  const caught = bad.filter((s) => findings(s).length === 1).length;
  const passed = good.filter((s) => findings(s).length === 0).length;
  const ok = caught === bad.length && passed === good.length;
  console.log(
    ok
      ? `self-test OK: caught ${caught}/${bad.length} equality checks, passed ${passed}/${good.length} ladder calls, top-tier names and comments`
      : `self-test FAILED: caught ${caught}/${bad.length}, passed ${passed}/${good.length}`,
  );
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes("--self-test")) selfTest();

const files = DIRS.flatMap((d) => walk(join(root, d), []));
let total = 0;
for (const f of files) {
  const rel = relative(root, f).split("\\").join("/");
  if (EXEMPT.has(rel)) continue;
  for (const hit of findings(readFileSync(f, "utf8"))) {
    total++;
    console.log(`${rel}:${hit.line}  ${hit.text}`);
  }
}
console.log(
  total
    ? `${total} role equality check(s) across ${files.length} files. Use hasMinRole, hasCapability or isStaffRole.`
    : `0 role equality checks across ${files.length} files`,
);
process.exit(total ? 1 : 0);
