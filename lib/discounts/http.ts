import "server-only";
import { NextResponse } from "next/server";
import { RATE_LIMITED_MESSAGE } from "./guess-limit";
import type { DiscountRefused } from "./service";

export function refusedResponse(err: DiscountRefused): NextResponse {
  return NextResponse.json(
    { status: "error", code: err.code, message: err.message, error: err.message },
    { status: err.code === "CODE_PENDING" ? 409 : 422 },
  );
}

export function rateLimitedResponse(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { status: "error", code: "RATE_LIMITED", message: RATE_LIMITED_MESSAGE, error: RATE_LIMITED_MESSAGE },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  );
}
