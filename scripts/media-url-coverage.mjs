/**
 * No public route answers with a video URL that nobody decided about.
 *
 * A list of routes kept by hand goes stale the day a route is added, so this keeps none: the strip functions in `lib/api/playback.ts` mark their result's type (`Gated`), and
 * the TypeScript checker is asked what each response in `app/api` is made of. Anything with a media URL field and no
 * mark fails. Comments and strings are not read, and a route added tomorrow is covered without touching this file.
 *
 *   node scripts/media-url-coverage.mjs              check the tree
 *   node scripts/media-url-coverage.mjs --self-test  prove it fails on a planted leak and passes on a stripped one
 *
 * Its limits: it sees types and route handlers. An answer cast to `any`, a media address renamed to another field,
 * and props a server page hands to the browser are not seen.
 */
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "..").replaceAll("\\", "/");
const MEDIA = ["hlsUrl", "mp4Url", "hlsPath", "mp4Path"];
const MARK = "__playbackGated";
/** The one place allowed to say something is gated. */
const OWNER = "lib/api/playback.ts";

/** Every route under these asks for staff or a server secret before anything else. */
const PRIVATE = ["app/api/admin/", "app/api/playout/", "app/api/internal/", "app/api/cron/"];

const rel = (file) => path.relative(ROOT, file).replaceAll("\\", "/");

function compilerOptions() {
  const read = ts.readConfigFile(`${ROOT}/tsconfig.json`, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent({ ...read.config, include: [], files: [] }, ts.sys, ROOT);
  return { ...options, noEmit: true, incremental: false };
}

/** Run over route files; `virtual` adds in-memory files, for the self-test. */
function check(files, virtual = new Map()) {
  const options = compilerOptions();
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (f) => virtual.has(f) || fileExists(f);
  host.readFile = (f) => virtual.get(f) ?? readFile(f);
  host.getSourceFile = (f, lang, ...rest) =>
    virtual.has(f) ? ts.createSourceFile(f, virtual.get(f), lang, true) : getSourceFile.call(host, f, lang, ...rest);

  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const problems = [];
  let responses = 0;

  function leaks(type, at, trail, seen, depth) {
    if (depth > 7 || seen.has(type)) return;
    seen.add(type);
    if (type.isUnion()) {
      for (const member of type.types) leaks(member, at, trail, new Set(seen), depth);
      return;
    }
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      for (const item of checker.getTypeArguments(type)) leaks(item, at, `${trail}[]`, seen, depth + 1);
      return;
    }
    if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return;
    const props = checker.getPropertiesOfType(type);
    const media = props.filter((p) => MEDIA.includes(p.name)).map((p) => p.name);
    if (media.length && !props.some((p) => p.name === MARK)) {
      problems.push(`${at}: ${trail || "response"} carries ${media.join(", ")} without a strip from ${OWNER}`);
      return;
    }
    const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    if (index) leaks(index, at, `${trail}[key]`, seen, depth + 1);
    for (const p of props) {
      if (MEDIA.includes(p.name)) continue;
      const t = checker.getTypeOfSymbol(p);
      if (t.getCallSignatures().length === 0) leaks(t, at, trail ? `${trail}.${p.name}` : p.name, seen, depth + 1);
    }
  }

  for (const file of files) {
    const source = program.getSourceFile(file);
    if (!source) {
      problems.push(`${rel(file)}: could not be read`);
      continue;
    }
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.arguments.length > 0) {
        const callee = node.expression.getText(source);
        // A helper that builds the response (`ok(data)`) is a way out too, so anything returning one is read.
        const returns = checker.getTypeAtLocation(node).getSymbol()?.getName();
        const answers = returns === "NextResponse" || returns === "Response";
        if (answers || /^(NextResponse\.json|Response\.json|JSON\.stringify)$/.test(callee)) {
          responses += 1;
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          for (const arg of node.arguments) {
            leaks(checker.getTypeAtLocation(arg), `${rel(file)}:${line}`, "", new Set(), 0);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  // The mark means "a strip decided this". Written anywhere else, it would be a way round the check.
  for (const source of program.getSourceFiles()) {
    const name = rel(source.fileName);
    if (name === OWNER || name.startsWith("..") || name.includes("node_modules")) continue;
    const visit = (node) => {
      if (ts.isIdentifier(node) && (node.text === "Gated" || node.text === MARK)) {
        problems.push(`${name}: uses ${node.text}, which only ${OWNER} may`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return { problems: [...new Set(problems)], responses };
}

function publicRoutes() {
  return ts.sys
    .readDirectory(`${ROOT}/app/api`, [".ts", ".tsx"])
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\/route\.tsx?$/.test(f) && !PRIVATE.some((p) => rel(f).startsWith(p)));
}

function selfTest() {
  const at = (name) => `${ROOT}/app/api/__selftest__/${name}/route.ts`;
  const route = (body) =>
    `import { NextResponse } from "next/server";
import { listVods } from "@/lib/api/vods";
import { resolveViewer, stripVodPlaybackAll } from "@/lib/api/playback";
export async function GET() {
${body}
}
`;
  const cases = [
    ["leak", true, `  return NextResponse.json({ items: await listVods() });`],
    ["one-field", true, `  return NextResponse.json((await listVods()).map((v) => ({ id: v.id, mp4Url: v.mp4Url })));`],
    ["helper", true, `  const ok = (data: unknown) => NextResponse.json(data);\n  return ok({ items: await listVods() });`],
    ["stripped", false, `  return NextResponse.json({ items: stripVodPlaybackAll(await listVods(), await resolveViewer()) });`],
    ["no-media", false, `  // hlsUrl in a comment is not a field\n  return NextResponse.json((await listVods()).map((v) => v.title));`],
  ];
  let failed = 0;
  for (const [name, shouldFail, body] of cases) {
    const file = at(name);
    const { problems } = check([file], new Map([[file, route(body)]]));
    const ok = problems.length > 0 === shouldFail;
    if (!ok) failed += 1;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${problems.length} problem(s), expected ${shouldFail ? "some" : "none"}`);
    if (!ok) console.log(problems.join("\n"));
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const routes = publicRoutes();
  const { problems, responses } = check(routes);
  console.log(`media URL coverage: ${routes.length} public routes, ${responses} responses read, ${problems.length} problem(s)`);
  for (const p of problems) console.log(`  ${p}`);
  // A zero with nothing read is a broken checker, not a clean tree.
  process.exit(problems.length > 0 || routes.length === 0 || responses === 0 ? 1 : 0);
}
