import { NextResponse } from "next/server";
import { cardUpdateLink } from "@/lib/api/subscriptions";
import { getCurrentUser } from "@/lib/auth/guards";

/** POST: Paystack's page for changing the card the monthly charge is taken from. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });
  const url = await cardUpdateLink(user.id).catch(() => null);
  if (!url) {
    return NextResponse.json(
      {
        status: "error",
        code: "CARD_LINK_UNAVAILABLE",
        message: "Paystack did not give a link. Turn renewal off and subscribe again with the new card.",
      },
      { status: 502 },
    );
  }
  return NextResponse.json({ status: "ok", data: { url } });
}
