import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";
import { issueSanction, SANCTION_KINDS } from "@/lib/sanctions";

const createSchema = z.object({
  kind: z.enum(SANCTION_KINDS),
  reason: z.string().min(1).max(500),
  /** Seconds until expiry. Omit / null = permanent. */
  expiresInSec: z.number().int().positive().max(60 * 60 * 24 * 365).optional(),
});

/**
 * POST /api/admin/users/[id]/sanction
 *
 * Issue a sanction (suspended / banned / chat_banned). For `suspended` and
 * `banned`, also revokes all active sessions of the target user so they're
 * kicked immediately.
 *
 * Requires `moderator+` for chat_banned, `admin+` for suspended/banned.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: targetUserId } = await params;
  const json = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  const { kind, reason, expiresInSec } = parsed.data;

  const minRole = kind === "chat_banned" ? "moderator" : "admin";
  const guard = await requireMinRole(minRole);
  if (!guard.ok) return guard.response;

  const issued = await issueSanction({
    actor: { id: guard.user.id, role: guard.role },
    targetUserId,
    kind,
    reason,
    expiresInSec,
  });
  if (!issued.ok) {
    const [status, error] = {
      self: [400, "Cannot sanction yourself"],
      not_found: [404, "User not found"],
      outranked: [403, `Cannot sanction a ${issued.targetRole}`],
      already_active: [409, `User already has active ${kind} sanction`],
    }[issued.refusal] as [number, string];
    return NextResponse.json({ error }, { status });
  }

  return NextResponse.json({
    ok: true,
    sanctionId: issued.sanctionId,
    kind,
    expiresAt: issued.expiresAt,
    sessionsRevoked: issued.sessionsRevoked,
  });
}

/**
 * GET /api/admin/users/[id]/sanction
 *
 * Returns all sanctions for a user (active + historical) ordered newest first.
 * Requires `moderator+`.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireMinRole("moderator");
  if (!guard.ok) return guard.response;
  const { id: targetUserId } = await params;

  const rows = await db
    .select()
    .from(schema.userSanctions)
    .where(eq(schema.userSanctions.userId, targetUserId))
    .orderBy(schema.userSanctions.createdAt);

  return NextResponse.json({ sanctions: rows.reverse() });
}
