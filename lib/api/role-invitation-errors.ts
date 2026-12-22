import { NextResponse } from "next/server";

const ERRORS = {
  INVITE_NOT_FOUND: [404, "That invitation is no longer waiting."],
  ROLE_NOT_GRANTABLE: [403, "You cannot grant that role, so you cannot change this invitation."],
  INVITE_CONFLICT: [409, "Someone else was inviting this address. Try again."],
  RATE_LIMITED: [429, "Too many role emails at once. Try again in a few minutes."],
} as const;

export function invitationError(code: keyof typeof ERRORS) {
  const [status, message] = ERRORS[code];
  return NextResponse.json({ status: "error", code, message, error: message }, { status });
}
