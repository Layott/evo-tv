import { sql } from "drizzle-orm";
import { pgTable, text, index, uniqueIndex, timestamp } from "drizzle-orm/pg-core";
import { user } from "./users";

/**
 * A role waiting for somebody who has no account yet. Owned by
 * lib/auth/role-grants.ts: nothing else writes this table.
 *
 * Only the SHA-256 of the emailed token is kept (R63).
 */
export const roleInvitations = pgTable(
  "role_invitations",
  {
    id: text("id").primaryKey(),
    /** Lower case. */
    email: text("email").notNull(),
    role: text("role").notNull(),
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "string" }),
    acceptedUserId: text("accepted_user_id").references(() => user.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [
    uniqueIndex("role_invitations_open_email_uq")
      .on(t.email)
      .where(sql`${t.acceptedAt} is null and ${t.revokedAt} is null`),
    index("role_invitations_token_idx").on(t.tokenHash),
  ],
);
