import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { requireCapability } from "@/lib/api/admin";
import { requireMinRole } from "@/lib/auth/guards";
import { actOnFlag, listFlags } from "@/lib/restream-watch/alarm";
import { decideSuspect, listSuspects } from "@/lib/restream-watch/suspects";
import { KEYWORD_KINDS, addKeyword, addWatch, overview, removeKeyword, removeWatch, setList } from "@/lib/restream-watch/setup";

/**
 * The restream watch screen. GET: what is on, the quota, the alarm list, the suspects and the setup.
 * POST: one action. Ending sign-ins or banning needs an admin; the rest the broadcast room.
 */
export const dynamic = "force-dynamic";

const error = (status: number, code: string, message: string) =>
  NextResponse.json({ status: "error", code, message }, { status });

const isoOrNull = z.string().datetime().nullable();
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("flag"), subject: z.string().max(100), do: z.enum(["dismiss", "end_sessions", "ban"]), confirmStaff: z.boolean().optional() }),
  z.object({ action: z.literal("suspect"), id: z.string().max(64), status: z.enum(["match", "not_ours"]) }),
  z.object({ action: z.literal("add_watch"), kind: z.enum(["event", "stream"]), targetId: z.string().min(1).max(64), startsAt: isoOrNull, endsAt: isoOrNull }),
  z.object({ action: z.literal("remove_watch"), id: z.string().max(64) }),
  z.object({ action: z.literal("add_keyword"), term: z.string().trim().min(2).max(60), kind: z.enum(KEYWORD_KINDS) }),
  z.object({ action: z.literal("remove_keyword"), id: z.string().max(64) }),
  z.object({ action: z.literal("set_list"), list: z.enum(["allowed-channels", "telegram-channels"]), items: z.array(z.string().max(100)).max(100) }),
]);

export async function GET() {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const [setup, flags, suspects] = await Promise.all([overview(), listFlags(), listSuspects()]);
  return NextResponse.json({ status: "ok", data: { ...setup, flags, suspects } });
}

export async function POST(req: NextRequest) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const parsed = action.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error(422, "VALIDATION_FAILED", "That request was not valid.");
  const input = parsed.data;
  const actorId = guard.user.id;
  const done = () => NextResponse.json({ status: "ok", data: {} });

  switch (input.action) {
    case "flag": {
      let role: string = guard.role;
      if (input.do !== "dismiss") {
        const admin = await requireMinRole("admin");
        if (!admin.ok) return error(403, "ADMIN_ONLY", "Only an admin can end sign-ins or ban an account.");
        role = admin.role;
      }
      const result = await actOnFlag({ id: actorId, role }, input.subject, input.do, input.confirmStaff);
      if (result.ok) return NextResponse.json({ status: "ok", data: { sessionsEnded: result.sessionsEnded } });
      const [status, message] = {
        not_found: [404, "That entry is gone."],
        no_account: [409, "No account is tied to this source. Block its network instead."],
        staff: [409, "This is a staff account. Confirm that you mean it."],
        self: [400, "You cannot do this to your own account."],
        outranked: [403, "You cannot do this to an account of that rank."],
        already_active: [409, "That account is already banned."],
      }[result.refusal] as [number, string];
      return error(status, result.refusal.toUpperCase(), message);
    }
    case "suspect":
      return (await decideSuspect(actorId, input.id, input.status)) ? done() : error(404, "NOT_FOUND", "That entry is gone.");
    case "add_watch":
      if (input.kind === "event" && !(input.startsAt && input.endsAt)) return error(422, "WINDOW_REQUIRED", "An event watch needs a start and an end.");
      return (await addWatch(actorId, { kind: input.kind, targetId: input.targetId, startsAt: input.startsAt, endsAt: input.endsAt }))
        ? done()
        : error(404, "NOT_FOUND", "That event or channel does not exist.");
    case "remove_watch":
      return (await removeWatch(actorId, input.id)) ? done() : error(404, "NOT_FOUND", "That watch is gone.");
    case "add_keyword":
      return (await addKeyword(actorId, input.term, input.kind)) ? done() : error(409, "KEYWORD_EXISTS", "That word is already on the list.");
    case "remove_keyword":
      return (await removeKeyword(actorId, input.id)) ? done() : error(404, "NOT_FOUND", "That word is gone.");
    case "set_list":
      await setList(actorId, input.list, input.items);
      return done();
  }
}
