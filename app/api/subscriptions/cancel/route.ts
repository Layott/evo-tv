import { NextResponse } from "next/server";
import { cancelSubscription } from "@/lib/api/subscriptions";
import { getCurrentUser } from "@/lib/auth/guards";
import { RenewalError } from "@/lib/subscriptions/renewal";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });
  try {
    await cancelSubscription(user.id);
  } catch (err) {
    if (!(err instanceof RenewalError)) throw err;
    return NextResponse.json(
      { status: "error", code: err.code, message: err.message },
      { status: err.code === "RENEWAL_NOT_READY" ? 409 : 502 },
    );
  }
  return NextResponse.json({ ok: true });
}
