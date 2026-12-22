import "server-only";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { PARTY_CODES, type PartyCode } from "./model";

const NO_STORE = { "Cache-Control": "private, no-store" };

export class PartyError extends Error {
  constructor(
    readonly code: PartyCode,
    message?: string,
    readonly retryAfterSec?: number,
  ) {
    super(message ?? PARTY_CODES[code][1]);
  }
}

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ status: "ok", data }, { status, headers: NO_STORE });
}

/** Turns a refusal into its coded response; anything else is logged and answers without details (R79). */
export async function handle(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof PartyError) {
      return NextResponse.json(
        { status: "error", code: err.code, message: err.message },
        {
          status: PARTY_CODES[err.code][0],
          headers: err.retryAfterSec ? { ...NO_STORE, "Retry-After": String(err.retryAfterSec) } : NO_STORE,
        },
      );
    }
    log.error("parties.request_failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json(
      { status: "error", code: "SERVER_ERROR", message: "Something went wrong. Try again." },
      { status: 500, headers: NO_STORE },
    );
  }
}
