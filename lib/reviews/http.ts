import "server-only";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ReviewError, STATUS_FOR_CODE } from "./errors";

const NO_STORE = { "Cache-Control": "no-store" };

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ status: "ok", data }, { status, headers: NO_STORE });
}

export function fail(err: ReviewError): NextResponse {
  return NextResponse.json(
    { status: "error", code: err.code, message: err.message },
    {
      status: STATUS_FOR_CODE[err.code],
      headers: err.retryAfterSec ? { ...NO_STORE, "Retry-After": String(err.retryAfterSec) } : NO_STORE,
    },
  );
}

/** Turns a refusal into its coded response; anything else is logged and answers without details (R79). */
export async function handle(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ReviewError) return fail(err);
    log.error("reviews.request_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json(
      { status: "error", code: "SERVER_ERROR", message: "Something went wrong. Try again." },
      { status: 500, headers: NO_STORE },
    );
  }
}
