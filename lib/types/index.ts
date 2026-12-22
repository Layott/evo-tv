import type { Pillar } from "@/lib/pillars";

export type UUID = string;
export type ISODate = string;

import type { PlatformRole } from "@/lib/auth/role-catalog";

/**
 * The signed-in role, which is the platform ladder. This was its own five-name
 * union with no head_admin, so the client could not even name the highest
 * role: the session carried "head_admin" and every check typed against this
 * one could only compare it with "admin", and lose.
 */
export type Role = PlatformRole;

/**
 * Content maturity rating. Ordered kids<pg<teen<mature
 * (ranks kids=0, pg=1, teen=2, mature=3).
 */
export type MaturityRating = "kids" | "pg" | "teen" | "mature";

export interface Profile {
  id: UUID;
  handle: string;
  /**
   * The address this account signs in with.
   *
   * Absent from this type until now, so the client dropped it when mapping
   * `/api/users/me`, and the settings screen invented `${handle}@evo.tv` to
   * fill the gap. It showed every user an address that does not exist and is
   * not theirs.
   */
  email: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  role: Role;
  country: string;
  onboardedAt: ISODate | null;
  createdAt: ISODate;
}

export interface UserPrefs {
  userId: UUID;
  favoriteGames: UUID[];
  favoriteTeams: UUID[];
  favoritePlayers: UUID[];
  notifOptIn: {
    goLive: boolean;
    eventReminder: boolean;
    newVod: boolean;
    weeklyDigest: boolean;
  };
  playback: {
    defaultQuality: "auto" | "1080p" | "720p" | "480p" | "360p";
    captions: boolean;
    autoplay: boolean;
  };
  language: "en" | "fr" | "pt" | "ha" | "yo" | "ig" | "sw";
  theme: "system" | "light" | "dark";
  maturityPreference?: MaturityRating;
}

export interface Game {
  id: UUID;
  slug: string;
  name: string;
  shortName: string;
  coverUrl: string;
  iconUrl: string;
  category: "br" | "fps" | "moba" | "sports" | "fighting";
  platform: "mobile" | "pc" | "console";
  activePlayers: number;
  enabled: boolean;
  featured: boolean;
  displayOrder: number;
}

export interface Team {
  id: UUID;
  slug: string;
  name: string;
  tag: string;
  logoUrl: string;
  country: string;
  region: string;
  gameId: UUID;
  ranking: number;
  followers: number;
  wins: number;
  losses: number;
}

export interface Player {
  id: UUID;
  handle: string;
  realName: string;
  avatarUrl: string;
  teamId: UUID | null;
  gameId: UUID;
  role: string;
  country: string;
  kda: number;
  followers: number;
}

export type EventStatus = "scheduled" | "live" | "completed" | "cancelled";
export type EventTier = "s" | "a" | "b" | "c";

export interface EsportsEvent {
  id: UUID;
  slug: string;
  title: string;
  gameId: UUID;
  startsAt: ISODate;
  endsAt: ISODate;
  status: EventStatus;
  tier: EventTier;
  bannerUrl: string;
  thumbnailUrl: string;
  description: string;
  prizePoolNgn: number;
  teamIds: UUID[];
  region: string;
  format: string;
  viewerCount?: number;
}

export type MatchState = "scheduled" | "live" | "completed";

export interface Match {
  id: UUID;
  eventId: UUID;
  teamAId: UUID;
  teamBId: UUID;
  scheduledAt: ISODate;
  state: MatchState;
  scoreA: number;
  scoreB: number;
  round: string;
  bestOf: number;
}

export type StreamerType = "official" | "creator";

/** Phase 9a - top-level content pillar. */
export type ContentPillar = Pillar;

export interface Stream {
  id: UUID;
  title: string;
  description: string;
  eventId: UUID | null;
  /**
   * Where this stream's broadcast arrives from: a Cloudflare Stream live
   * input, our own nginx-rtmp, or a manifest URL pasted by hand.
   */
  ingestKind: "manual" | "cloudflare" | "rtmp";
  /** The flagship channel. At most one stream carries this. */
  isMainChannel?: boolean;
  /** Null for anime, lifestyle and podcast programmes. */
  gameId: UUID | null;
  channelId?: UUID | null;
  streamerType: StreamerType;
  streamerName: string;
  streamerAvatarUrl: string;
  isLive: boolean;
  startedAt: ISODate | null;
  endedAt: ISODate | null;
  hlsUrl: string;
  thumbnailUrl: string;
  /**
   * Audience size, admin only.
   *
   * Absent means the caller is not allowed to know, which is different from 0,
   * meaning nobody is watching. Stripped server-side in lib/api/counts.ts, so
   * the number is not in the JSON at all rather than merely hidden in the UI.
   */
  viewerCount?: number;
  peakViewerCount?: number;
  language: string;
  tags: string[];
  isPremium: boolean;
  pillar?: ContentPillar;
  /** Every pillar it sits under; empty means unfiled. `pillar` is the first. */
  pillars?: ContentPillar[];
  maturityRating?: MaturityRating;
  contentTags?: string[];
  /**
   * How long a broadcast survives losing its feed, in seconds. Admin only.
   *
   * Typed here rather than cast at the call site, which is how the admin screen
   * came to read a field the list endpoint never sent: the cast made it look
   * present and the fallback quietly answered for it.
   */
  reconnectWindowSec?: number;
  /** Keep a replay of every broadcast. Admin only; the main channel is never recorded. */
  replaysEnabled?: boolean;
  /** Pre-announced airtime for EPG. NULL for unscheduled or live-only streams. */
  scheduledStartAt?: ISODate | null;
  /** Pre-announced duration in minutes. Pairs with scheduledStartAt. */
  scheduledDurationMin?: number | null;
}

export interface VodChapter {
  label: string;
  startSec: number;
}

export interface Vod {
  id: UUID;
  /** The channel (streams row) it belongs to, or null. */
  streamId: UUID | null;
  /** True when this is the replay of a broadcast; false for an uploaded video. */
  isReplay?: boolean;
  /** URL slug. Null on rows created before migration 0035; address those by id. */
  slug: string | null;
  title: string;
  description: string;
  /** Null for anime, lifestyle and podcast programmes. */
  gameId: UUID | null;
  durationSec: number;
  hlsUrl: string;
  mp4Url: string;
  thumbnailUrl: string;
  publishedAt: ISODate;
  /**
   * When it becomes visible, or null if it already is.
   *
   * Present on an admin read so a scheduled row can be shown as scheduled.
   * Public lists never contain an unreleased row at all.
   */
  publishAt?: ISODate | null;
  chapters: VodChapter[];
  /**
   * Audience size, admin only.
   *
   * Absent means the caller is not allowed to know, which is different from 0,
   * meaning nobody is watching. Stripped server-side in lib/api/counts.ts, so
   * the number is not in the JSON at all rather than merely hidden in the UI.
   */
  viewCount?: number;
  likeCount: number;
  isPremium: boolean;
  pillar?: ContentPillar;
  /** Every pillar it sits under; empty means unfiled. `pillar` is the first. */
  pillars?: ContentPillar[];
  maturityRating?: MaturityRating;
  contentTags?: string[];
}

export interface Clip {
  id: UUID;
  vodId: UUID | null;
  streamId: UUID | null;
  title: string;
  creatorHandle: string;
  creatorAvatarUrl: string;
  durationSec: number;
  mp4Url: string;
  /** Set by the API when it withheld `mp4Url`: the clip is cut from something this viewer may not watch. */
  requiresAuth?: true;
  requiresPremium?: true;
  comingSoon?: true;
  thumbnailUrl: string;
  /**
   * Audience size, admin only.
   *
   * Absent means the caller is not allowed to know, which is different from 0,
   * meaning nobody is watching. Stripped server-side in lib/api/counts.ts, so
   * the number is not in the JSON at all rather than merely hidden in the UI.
   */
  viewCount?: number;
  likeCount: number;
  createdAt: ISODate;
  gameId: UUID;
  pillar?: ContentPillar;
  /** Every pillar it sits under; empty means unfiled. `pillar` is the first. */
  pillars?: ContentPillar[];
  maturityRating?: MaturityRating;
  contentTags?: string[];
}

/* ── Phase 9b - Shows / Seasons / Episodes ───────────────────────────── */

export type ShowOriginType = "evo_original" | "licensed" | "syndicated";
export type ShowStatus = "airing" | "completed" | "upcoming" | "hiatus";
export type WatchlistStatus =
  | "watching"
  | "completed"
  | "on_hold"
  | "dropped"
  | "plan_to_watch";

export interface Show {
  id: UUID;
  slug: string;
  title: string;
  synopsis: string;
  heroUrl: string;
  posterUrl: string;
  pillar: ContentPillar;
  pillars: ContentPillar[];
  originType: ShowOriginType;
  status: ShowStatus;
  primaryCreatorHandle: string;
  totalSeasons: number;
  totalEpisodes: number;
  /** Average of the visible viewer reviews, from the Reviews model. Null when there are none. */
  rating: number | null;
  ratingCount: number;
  releasedAt: ISODate;
  tags: string[];
  /**
   * Free or paid, same flag `Stream` and `Vod` carry. Optional because rows
   * written before the column existed have nothing to report, and a caller
   * that treats a missing value as free matches the column default.
   */
  isPremium?: boolean;
  maturityRating?: MaturityRating;
  contentTags?: string[];
}

export interface Season {
  id: UUID;
  showId: UUID;
  seasonNumber: number;
  title: string;
  episodeCount: number;
  releasedAt: ISODate;
}

export interface Episode {
  id: UUID;
  showId: UUID;
  seasonId: UUID;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  synopsis: string;
  thumbnailUrl: string;
  runtimeSec: number;
  hlsUrl: string;
  introStartSec?: number;
  introEndSec?: number;
  premiereAt: ISODate;
  releasedAt: ISODate;
  /** Overrides the show's tier for this one episode. See `Show.isPremium`. */
  isPremium?: boolean;
  maturityRating?: MaturityRating;
  contentTags?: string[];
}

export interface ChatMessage {
  id: UUID;
  /**
   * Where the message lives.
   *
   * A message belongs to a live broadcast or to a recording, never both and
   * never neither. `streamId` stays for every existing caller; `vodId` is set
   * instead of it under a VOD.
   */
  streamId: UUID | null;
  vodId?: UUID | null;
  /** The message this one answers, when it answers one. */
  parentId?: UUID | null;
  /** The answered message, flattened for rendering: author and a short quote. */
  parent?: { id: UUID; userHandle: string | null; body: string } | null;
  userId: UUID;
  /**
   * Null when the account has never set a handle, which is the default state
   * of every new account. This was typed as a plain string, so nothing warned
   * when a null reached the renderer and threw inside React.
   */
  userHandle: string | null;
  userAvatarUrl: string;
  userRole: Role;
  /** The paid plan shown as a badge beside the name. Absent for free viewers. */
  memberPlan?: SubscriptionTier;
  body: string;
  createdAt: ISODate;
  isDeleted: boolean;
  isPinned: boolean;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

/** Who may vote. Never "anyone": an unidentified vote can be cast a thousand times. */
export type PollAudience = "signed_in" | "subscribers";

export interface Poll {
  id: UUID;
  streamId: UUID;
  question: string;
  options: PollOption[];
  createdAt: ISODate;
  closesAt: ISODate;
  isClosed: boolean;
  totalVotes: number;
  whoCanVote: PollAudience;
  /** When false the totals are withheld until it closes. */
  showResultsLive: boolean;
  /** When true the winner takes the screen over the video at the close. */
  showWinnerOnStream: boolean;
  allowVoteChange: boolean;
  /**
   * The option this viewer chose, when the server knows who is asking.
   *
   * Absent rather than null for a signed-out caller, so "not voted" and "not
   * identified" cannot be confused by a client deciding whether to highlight a
   * choice.
   */
  myVote?: string | null;
}

export type FollowTarget = "team" | "player" | "streamer";

export interface Follow {
  userId: UUID;
  targetType: FollowTarget;
  targetId: UUID;
  createdAt: ISODate;
}

export type SubscriptionTier = "free" | "supporter" | "premium" | "plus";
export type SubscriptionStatus = "active" | "past_due" | "canceled" | "paused";

export interface Subscription {
  id: UUID;
  userId: UUID;
  tier: SubscriptionTier;
  /** The plan's name as the screens print it. */
  planName: string;
  status: SubscriptionStatus;
  provider: "paystack" | "stripe" | "mock";
  providerSubId: string;
  currentPeriodEnd: ISODate;
  priceNgn: number;
  createdAt: ISODate;
  /** The card is charged again each month until this is turned off. */
  autoRenew: boolean;
  nextChargeAt: ISODate | null;
}

export interface ProductVariant {
  id: string;
  label: string;
  priceNgn: number;
  inventory: number;
}

export interface Product {
  id: UUID;
  slug: string;
  name: string;
  description: string;
  category: "jersey" | "apparel" | "accessory" | "digital" | "collectible";
  priceNgn: number;
  images: string[];
  variants: ProductVariant[];
  featured: boolean;
  active: boolean;
  teamId: UUID | null;
  /** The show this came out of, when it came out of one. */
  showId: UUID | null;
  inventory: number;
}

export type OrderStatus =
  | "pending"
  | "paid"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";

export interface OrderItem {
  productId: UUID;
  productName: string;
  variantId: string | null;
  variantLabel: string | null;
  qty: number;
  unitPriceNgn: number;
  thumbnailUrl: string;
}

export interface Order {
  id: UUID;
  userId: UUID;
  status: OrderStatus;
  items: OrderItem[];
  subtotalNgn: number;
  shippingNgn: number;
  /** What a discount code took off. Absent on orders held only in a browser. */
  discountNgn?: number;
  totalNgn: number;
  shipping: {
    fullName: string;
    phone: string;
    address1: string;
    address2: string;
    city: string;
    state: string;
    country: string;
  };
  paymentProvider: "paystack" | "stripe";
  paymentRef: string;
  createdAt: ISODate;
  trackingNumber: string | null;
}

export type AdPlacement =
  | "home_banner"
  | "stream_preroll"
  /** A break during the always-on channel, at the interval admins set. */
  | "mid_roll"
  /** What covers the player when the live feed drops. */
  | "live_filler"
  | "sidebar"
  | "between_content";

export interface Ad {
  id: UUID;
  placement: AdPlacement;
  mediaUrl: string;
  clickUrl: string;
  advertiser: string;
  active: boolean;
  startAt: ISODate;
  endAt: ISODate;
  weight: number;
  impressions: number;
  clicks: number;
}

export type NotificationType =
  | "stream_live"
  | "event_starting"
  | "new_vod"
  | "follow"
  | "order_update"
  | "subscription"
  | "system";

export interface NotificationItem {
  id: UUID;
  userId: UUID;
  type: NotificationType;
  title: string;
  body: string;
  imageUrl: string | null;
  linkUrl: string | null;
  readAt: ISODate | null;
  createdAt: ISODate;
}

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
}
