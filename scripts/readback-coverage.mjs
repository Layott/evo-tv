#!/usr/bin/env node
/**
 * readback-coverage: every field an admin edit route writes must come back in
 * the list the admin screen renders from.
 *
 * The streams editor has hit this twice. First the reconnect window, maturity
 * rating and pillar: saved to the row, missing from the list, so the editor
 * showed its fallback and every save looked like it had failed. Then the main
 * channel (7 December 2026): "Make main channel" said "This is now the main
 * channel" and nothing on the page changed, because `isMainChannel` was never
 * selected. A fault that happens twice gets a catcher.
 *
 * It reads the edit route for `update.<field> =` and the list route for the
 * keys of its `.select({...})`, comments stripped first so a word in a comment
 * cannot count as a column, and fails on any written field the list leaves out.
 *
 *   node scripts/readback-coverage.mjs              check the real routes
 *   node scripts/readback-coverage.mjs --self-test  prove it fails and passes
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Edit route, list route, and the fields the list may leave out with the
 * reason. An exemption without a reason is a decision nobody can check.
 */
const PAIRS = [
  {
    name: "streams",
    write: "app/api/admin/streams/[id]/route.ts",
    read: "app/api/admin/streams/route.ts",
    exempt: {},
  },
];

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function writtenFields(src) {
  const out = new Set();
  for (const m of stripComments(src).matchAll(/\bupdate\.([A-Za-z_]\w*)\s*=(?!=)/g)) out.add(m[1]);
  return out;
}

export function selectedFields(src) {
  const code = stripComments(src);
  const start = code.indexOf(".select({");
  if (start < 0) return new Set();
  // The object literal handed to .select, matched brace for brace.
  let depth = 0;
  let end = -1;
  for (let i = code.indexOf("{", start); i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = code.slice(code.indexOf("{", start) + 1, end);
  const out = new Set();
  for (const m of body.matchAll(/^\s*([A-Za-z_]\w*)\s*:/gm)) out.add(m[1]);
  return out;
}

export function missing(writeSrc, readSrc, exempt = {}) {
  const read = selectedFields(readSrc);
  return [...writtenFields(writeSrc)].filter((f) => !read.has(f) && !(f in exempt)).sort();
}

function selfTest() {
  const write = `
    const update: { a?: string } = {};
    // update.commented = 1;
    if (x) update.title = "t";
    if (y) update.isMainChannel = true;
    if (update.title === "x") {}
  `;
  const readMissing = `db.select({
      id: t.id,
      /* isMainChannel: t.isMainChannel, */
      title: t.title,
    }).from(t)`;
  const readComplete = `db.select({ id: t.id,
      title: t.title,
      isMainChannel: t.isMainChannel,
    }).from(t)`;
  const a = missing(write, readMissing);
  const b = missing(write, readComplete);
  const c = missing(write, readMissing, { isMainChannel: "write-only, reason" });
  const ok =
    JSON.stringify(a) === JSON.stringify(["isMainChannel"]) &&
    b.length === 0 &&
    c.length === 0;
  console.log(
    ok
      ? "self-test OK: catches a written field the list omits (even when it is only named in a comment), passes a complete list, honours an exemption"
      : `self-test FAILED: omitted=${JSON.stringify(a)} complete=${JSON.stringify(b)} exempt=${JSON.stringify(c)}`,
  );
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes("--self-test")) selfTest();

let failures = 0;
for (const p of PAIRS) {
  const gone = missing(
    readFileSync(join(root, p.write), "utf8"),
    readFileSync(join(root, p.read), "utf8"),
    p.exempt,
  );
  const written = writtenFields(readFileSync(join(root, p.write), "utf8")).size;
  if (gone.length) {
    failures += gone.length;
    console.log(`${p.name}: ${gone.length} of ${written} written fields never come back in the list: ${gone.join(", ")}`);
    console.log(`  add them to the .select in ${p.read}, or exempt them in scripts/readback-coverage.mjs with the reason`);
  } else {
    console.log(`${p.name}: all ${written} written fields come back in the list`);
  }
}
process.exit(failures ? 1 : 0);
