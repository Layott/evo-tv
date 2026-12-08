import { NextResponse } from "next/server";

/** The contract's envelope, built in one place. */
export type PlayoutCode = "UNAUTHORIZED" | "FORBIDDEN_CHANNEL" | "INVALID_BODY" | "RATE_LIMITED" | "SERVER_ERROR";

const STATUS: Record<PlayoutCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN_CHANNEL: 403,
  INVALID_BODY: 422,
  RATE_LIMITED: 429,
  SERVER_ERROR: 500,
};

const NO_STORE = { "Cache-Control": "no-store" };

export function ok(data: Record<string, unknown>, message = "OK"): NextResponse {
  return NextResponse.json({ status: "ok", data, message, code: null }, { headers: NO_STORE });
}

export function fail(code: PlayoutCode, message: string, extraHeaders: Record<string, string> = {}): NextResponse {
  return NextResponse.json(
    { status: "error", data: null, message, code },
    { status: STATUS[code], headers: { ...NO_STORE, ...extraHeaders } },
  );
}

export function rateLimited(retryAfterSec: number): NextResponse {
  return fail("RATE_LIMITED", "Too many requests. Wait a moment and try again.", {
    "Retry-After": String(retryAfterSec),
  });
}
