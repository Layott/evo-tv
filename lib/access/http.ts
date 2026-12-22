import "server-only";
import { NextResponse } from "next/server";

/** One answer shape for every paid access route (R35). */
export const ok = (data: unknown, status = 200) =>
  NextResponse.json({ status: "ok", data }, { status, headers: { "cache-control": "private, no-store" } });

export const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ status: "error", code, message }, { status, headers: { "cache-control": "private, no-store" } });
