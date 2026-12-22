import type { Metadata } from "next";

import { PartyRoomView } from "@/components/parties/party-room";

/**
 * An invite link. Public so a friend without an account sees what they are being asked to, and not indexed: the
 * address is the invitation.
 */
export const metadata: Metadata = {
  title: "Watch party",
  description: "Watch together on EVO TV, in step with a friend, with a chat beside it.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function WatchPartyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PartyRoomView token={token} />;
}
