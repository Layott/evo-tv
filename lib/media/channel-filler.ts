/**
 * When the main channel shows its own off-air loop, decided once.
 *
 * The home hero, the stream page and the channel page each made this call for
 * themselves, and each got a different answer: the hero hid the filler from
 * signed-out viewers and from anyone with a paid plan, the stream page never
 * mounted it for a channel with a manifest, and with no main channel set the
 * home page rendered nothing at all. The owner's rule (7 December 2026): the
 * filler is the channel's own loop and plays nonstop whenever there is no
 * playable video, for every viewer, paid plans and staff included. Paid plans
 * still skip the mid-programme ad breaks; that is decided elsewhere.
 *
 * Pure on purpose: every surface feeds it the same three facts and renders what
 * it returns, so the surfaces cannot drift apart again.
 */

export interface ChannelFacts {
  isLive: boolean;
  /** Empty when the stream has no source, or the API withheld it. */
  hlsUrl: string;
}

export type FillerReason =
  /** No stream is marked as the main channel. */
  | "no-channel"
  /** The main channel is not live. */
  | "offline"
  /** Live and signed in, but the stream has no manifest URL. */
  | "no-source"
  /** Live, but the viewer has no account, so no manifest was sent. */
  | "signed-out";

export interface FillerDecision {
  /** True when the filler loop takes the picture. False means play the feed. */
  filler: boolean;
  /** Why the filler is up. Null while the live feed plays. */
  reason: FillerReason | null;
  /**
   * Show the sign-in card over the filler. Only for a real live broadcast that
   * needs an account: the viewer is told why they cannot watch, and still sees
   * the channel running behind the card instead of an empty gate.
   */
  signInGate: boolean;
}

export function decideFiller(input: {
  channel: ChannelFacts | null;
  signedIn: boolean;
}): FillerDecision {
  const { channel, signedIn } = input;
  if (!channel) return { filler: true, reason: "no-channel", signInGate: false };
  if (!channel.isLive) return { filler: true, reason: "offline", signInGate: false };
  if (!signedIn) return { filler: true, reason: "signed-out", signInGate: true };
  if (!channel.hlsUrl.trim()) {
    return { filler: true, reason: "no-source", signInGate: false };
  }
  return { filler: false, reason: null, signInGate: false };
}
