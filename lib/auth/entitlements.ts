import { roleRank } from "@/lib/auth/role-catalog";

/** The weakest role that gets the paid experience without paying. */
const STAFF_FLOOR = "support_admin";

/*
 * Role and subscription are two facts, not one. Paying used to overwrite the
 * role, which demoted staff who bought a plan; reading "premium" off the role
 * alone then gave a paying admin nothing. So what a viewer may do is computed
 * from both, in `lib/api/entitlements`. Staff are entitled because support and
 * moderation cannot review content they are locked out of. A creator is not
 * staff.
 */

/**
 * Whether this role is staff, for the places that want to say "you are staff"
 * rather than "you can watch this".
 */
export function isStaff(role: string | null | undefined): boolean {
  return roleRank(role) >= roleRank(STAFF_FLOOR);
}
