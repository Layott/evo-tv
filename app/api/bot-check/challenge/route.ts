import { NextResponse } from "next/server";
import { issueChallenge } from "@/lib/bot-check";

export const dynamic = "force-dynamic";

/** Public: a fresh proof-of-work challenge for the bot check (R68). */
export async function GET() {
  return NextResponse.json(
    { status: "ok", data: await issueChallenge() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
