/**
 * The watch party model's words and limits. Safe to import in the browser; the app keeps the same shapes.
 */
export const PARTY_MAX_MEMBERS = 20;
/** A party whose host has been away this long is over. */
export const HOST_AWAY_END_MS = 30 * 60_000;
export const PARTY_MESSAGE_MAX = 300;
export const PARTY_NAME_MAX = 80;

export const TARGET_TYPES = ["stream", "vod", "episode"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export const PARTY_CODES = {
  AUTH_REQUIRED: [401, "Sign in to do that."],
  PLAN_REQUIRED: [403, "Hosting a watch party needs Premium Plus."],
  VALIDATION_FAILED: [422, "Check what you sent and try again."],
  PARTY_NOT_FOUND: [404, "That watch party does not exist."],
  PARTY_ENDED: [410, "This watch party has ended."],
  PARTY_FULL: [409, "This watch party is full."],
  REMOVED: [403, "The host removed you from this watch party."],
  NOT_A_MEMBER: [403, "Join the watch party first."],
  HOST_ONLY: [403, "Only the host can do that."],
  LIVE_PARTY: [409, "A live broadcast has no host controls."],
  NOT_WATCHABLE: [409, "That cannot be watched right now."],
  CHAT_BLOCKED: [403, "You are banned from chat."],
  MESSAGE_REFUSED: [422, "That message is not allowed."],
  RATE_LIMITED: [429, "Slow down and try again in a moment."],
} as const satisfies Record<string, readonly [number, string]>;

export type PartyCode = keyof typeof PARTY_CODES;

/** Why this viewer's own player has nothing to play. */
export type MediaLock =
  | "sign_in"
  | "premium"
  | "purchase"
  | "early_access"
  | "unaired"
  | "coming_soon"
  | "off_air"
  | "gone";

export const LOCK_SENTENCE: Record<MediaLock, string> = {
  sign_in: "Sign in to watch.",
  premium: "This one is for Premium members. Your own plan decides what plays for you.",
  purchase: "This one is sold on its own. You need to buy it to watch; joining does not open it.",
  early_access: "This episode is early access. It is not on demand for your plan yet.",
  unaired: "This episode has not aired yet.",
  coming_soon: "This video is not out yet.",
  off_air: "The channel is off air.",
  gone: "This video is no longer available.",
};

export interface PartyMedia {
  type: TargetType;
  id: string;
  title: string;
  thumbnailUrl: string;
  /** The page this is watched on outside a party. */
  href: string;
  isPremium: boolean;
  isLive: boolean;
  /** The 24/7 channel, which runs its own ad breaks. */
  isChannel: boolean;
  /** Null when locked. */
  src: string | null;
  locked: MediaLock | null;
}

export interface PartyMember {
  userId: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  isHost: boolean;
  here: boolean;
}

export interface PartyRoom {
  token: string;
  name: string;
  ended: boolean;
  host: { name: string; handle: string | null; avatarUrl: string | null };
  media: PartyMedia;
  memberCount: number;
  maxMembers: number;
  /** No seat can be had, idle ones included. */
  full: boolean;
  viewer: { signedIn: boolean; isHost: boolean; isMember: boolean; removed: boolean; userId: string | null };
  /** Members only. */
  members: PartyMember[];
  /** Members only, and only for a recording. */
  sync: import("./sync").SyncState | null;
}

export interface PartyMessage {
  id: string;
  userId: string;
  body: string;
  createdAt: string;
  userName: string;
  userAvatarUrl: string | null;
}

export interface MyParty {
  token: string;
  name: string;
  isHost: boolean;
  hostName: string;
  title: string;
  thumbnailUrl: string;
  memberCount: number;
  startedAt: string;
}

export type PartyFrame =
  | { type: "hello"; sync: import("./sync").SyncState | null }
  | ({ type: "sync" } & import("./sync").SyncState)
  | { type: "members" }
  | { type: "removed"; userId: string }
  | { type: "ended" }
  | { type: "message"; message: PartyMessage };

export const partyPath = (token: string) => `/watch-parties/${token}`;
