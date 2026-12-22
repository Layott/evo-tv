/** Where to report a confirmed copy, and the words to send. Pure. Filled in, sent by a person. */

export interface TakedownKit {
  where: string;
  address: string;
  text: string;
}

const WHERE = {
  youtube: { where: "YouTube copyright removal form", address: "https://www.youtube.com/copyright_complaint_form" },
  twitch: { where: "Twitch DMCA form (mark it Ongoing while it is live)", address: "https://www.twitch.tv/p/legal/dmca-guidelines/" },
  telegram: { where: "Telegram copyright email", address: "dmca@telegram.org" },
} as const;

export function takedownKit(suspect: {
  platform: keyof typeof WHERE;
  url: string;
  channelName: string;
  firstSeenAt: string;
  score: number | null;
}): TakedownKit {
  const match = suspect.score === null ? "" : `A frame of their picture matches our own feed (${Math.round(suspect.score * 100)}%).\n`;
  return {
    ...WHERE[suspect.platform],
    text: [
      "I am reporting an unauthorised copy of a broadcast owned by EVO TV (evotv.co).",
      "",
      `Infringing address: ${suspect.url}`,
      `Channel: ${suspect.channelName || "not named"}`,
      `First seen: ${suspect.firstSeenAt} (UTC)`,
      `Original work: EVO TV's live broadcast, https://evotv.co`,
      match + "We have not given this channel permission to show it.",
      "",
      "I have a good faith belief that this use is not authorised by the owner, its agent or the law.",
      "The information in this notice is accurate, and I am authorised to act for the owner.",
      "",
      "Full name:",
      "Contact email:",
      "Signature:",
    ].join("\n"),
  };
}
