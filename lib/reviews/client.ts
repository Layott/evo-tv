/**
 * The browser side of the Reviews model. Every refusal arrives as a code, and
 * the sentence a person reads is picked here from that code (R35, R44).
 */
import { BOT_CHECK_HEADER, solveBotCheck } from "@/lib/bot-check/client";
import { MESSAGE_FOR_CODE } from "./errors";
import type { ReviewCode, ReviewItem, ReviewPage, TargetType } from "./types";

export class ReviewRequestError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ReviewRequestError";
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "include", ...init });
  } catch {
    throw new ReviewRequestError("OFFLINE", "You seem to be offline. Try again.");
  }
  const json = (await res.json().catch(() => null)) as
    | { status: "ok"; data: T }
    | { status: "error"; code: string; message: string }
    | null;
  if (json?.status === "ok") return json.data;
  const code = json?.code ?? "SERVER_ERROR";
  throw new ReviewRequestError(
    code,
    // The server's sentence says which rule was broken; the table covers a reply with none.
    json?.message ?? MESSAGE_FOR_CODE[code as ReviewCode] ?? "Something went wrong. Try again.",
  );
}

const jsonInit = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

export function fetchReviews(
  targetType: TargetType,
  targetId: string,
  cursor?: string | null,
): Promise<ReviewPage> {
  const query = new URLSearchParams({ targetType, targetId });
  if (cursor) query.set("cursor", cursor);
  return call<ReviewPage>(`/api/reviews?${query}`);
}

export async function postReview(input: {
  targetType: TargetType;
  targetId: string;
  rating: number;
  body: string;
}): Promise<ReviewItem> {
  let proof: string;
  try {
    proof = await solveBotCheck();
  } catch {
    throw new ReviewRequestError("BOT_CHECK_FAILED", MESSAGE_FOR_CODE.BOT_CHECK_FAILED);
  }
  return call<ReviewItem>("/api/reviews", jsonInit("POST", input, { [BOT_CHECK_HEADER]: proof }));
}

export function editReview(id: string, patch: { rating: number; body: string }): Promise<ReviewItem> {
  return call<ReviewItem>(`/api/reviews/${encodeURIComponent(id)}`, jsonInit("PATCH", patch));
}

export function removeReview(id: string): Promise<{ deleted: boolean }> {
  return call<{ deleted: boolean }>(`/api/reviews/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function liveReviewsUrl(targetType: TargetType, targetId: string): string {
  return `/api/sse/reviews?${new URLSearchParams({ targetType, targetId })}`;
}
