import { NextResponse, type NextRequest } from "next/server";
import { requireMinRole } from "@/lib/auth/guards";
import { closePoll } from "@/lib/api/polls";

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Same door as starting a poll. `role !== "admin"` locked the head admin out.
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const poll = await closePoll(id);
  if (!poll) return new NextResponse("Not found", { status: 404 });
  return NextResponse.json({ poll });
}
