import type { NextRequest } from "next/server";

import { writeAudit } from "@/lib/api/audit";
import { authenticate } from "@/lib/playout/auth";
import { fail, ok } from "@/lib/playout/envelope";
import { replaceLibrary } from "@/lib/playout/library-store";
import { checkLibrary, MAX_LIBRARY_BODY_BYTES } from "@/lib/playout/validate-sync";

/**
 * POST /api/playout/v1/library   (scope: library)
 *
 * Full replace of the key channel's media list: names and lengths of the videos
 * the streaming PC can play, never the files. Files not listed are kept and
 * marked missing. Contract: docs/PLAYOUT-API.md. This is the one playout route
 * with a body up to 8 MB (20000 files); the others stay at 2.5 MB.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticate(req, "library");
    if (!auth.ok) return auth.response;
    const { key } = auth;

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > MAX_LIBRARY_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large (8 MB at most).");
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_LIBRARY_BODY_BYTES) return fail("INVALID_BODY", "The request body is too large (8 MB at most).");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return fail("INVALID_BODY", "The body is not valid JSON.");
    }
    const checked = checkLibrary(raw);
    if (!checked.ok) return fail("INVALID_BODY", checked.message);

    const { files, missing } = await replaceLibrary(key.stream.id, checked.library);

    void writeAudit({
      actorId: null,
      capability: "broadcast",
      action: "playout.library.publish",
      targetType: "stream",
      targetId: key.stream.id,
      before: null,
      after: { files, missing, folders: checked.library.folders.length, scenes: checked.library.scenes.length },
      meta: { keyId: key.keyId, keyLabel: key.label },
    });

    return ok({ files, missing }, `Stored ${files} file${files === 1 ? "" : "s"}, ${missing} missing.`);
  } catch (err) {
    console.error("[playout.library]", err instanceof Error ? err.message : err);
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}
