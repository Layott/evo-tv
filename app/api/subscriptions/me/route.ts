import { NextResponse } from "next/server";
import { getPlanState, renewingTiers } from "@/lib/api/subscriptions";
import { getCurrentUser } from "@/lib/auth/guards";
import { isTierId } from "@/lib/plans/model";
import { describeChange } from "@/lib/subscriptions/change";

/**
 * The viewer's plan: `subscription` (the highest running), `renewing` (what is
 * charged next) and `then` (a lower plan queued after it). With `?plan=`, also
 * `change`: what buying that plan would do.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });
  const state = await getPlanState(user.id);
  const target = new URL(req.url).searchParams.get("plan");
  if (!isTierId(target) || target === "free") return NextResponse.json(state);

  const current = state.subscription;
  return NextResponse.json({
    ...state,
    change: describeChange({
      target,
      current: current && { tier: current.tier, currentPeriodEnd: current.currentPeriodEnd },
      renewing: await renewingTiers(user.id),
    }),
  });
}
