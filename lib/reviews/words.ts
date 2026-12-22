/** Sentences that depend on the kind of thing, shared by the server and the page. */
import type { TargetType } from "./types";

export const VERIFIED_LABEL: Record<TargetType, string> = {
  product: "Verified purchase",
  plan: "Verified member",
  show: "Watched it",
  episode: "Watched it",
  vod: "Watched it",
  stream: "Watched it",
  event: "Watched it",
};

/** Why a person who is signed in may not review this, and what would change that. */
export function notEligibleSentence(type: TargetType): string {
  return type === "product"
    ? "Only people who have bought this can review it."
    : type === "plan"
      ? "Premium members can review Premium."
      : "You cannot review this.";
}
