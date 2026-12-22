import type {
  Ad,
  FeatureFlag,
  EsportsEvent,
  Game,
  Order,
  Player,
  Poll,
  Product,
  Profile,
  Stream,
  Team,
  Vod,
} from "@/lib/types";
import type { PlatformRole } from "@/lib/auth/role-catalog";
import type { Pillar } from "@/lib/pillars";
import { apiGet, apiSend } from "./_fetch";

/**
 * The admin control surface.
 *
 * This is the loop that matters for launch: an admin creates a stream, event,
 * product or ad here, it lands in Postgres, and the public site reads it back
 * through `lib/client/catalog.ts`. Nothing here is seeded or invented.
 *
 * Every route under `/api/admin/*` requires an admin session and 403s otherwise,
 * so these calls throw for a non-admin rather than silently doing nothing.
 */

/* ── Streams ────────────────────────────────────────────────────────────── */

export interface AdminListOptions {
  limit?: number;
  offset?: number;
  /** Omit for active only, "include" for both, "only" for deleted. */
  deleted?: "only" | "include";
}

export async function adminListStreams(
  opts: AdminListOptions & { gameId?: string; isLive?: boolean } = {},
): Promise<{ streams: Stream[]; total: number }> {
  const res = await apiGet<{ streams: Stream[]; total: number }>(
    "/api/admin/streams",
    {
      gameId: opts.gameId,
      isLive: opts.isLive,
      deleted: opts.deleted,
      limit: opts.limit ?? 100,
      offset: opts.offset ?? 0,
    },
  );
  return res ?? { streams: [], total: 0 };
}

export interface CreateStreamInput {
  title: string;
  /** Null for anime, lifestyle and podcast programmes, which have no game. */
  gameId?: string | null;
  /** What the programme is. Drives the schedule and week-grid filters. */
  /** Null means unfiled: none of the three, rather than defaulted to esports. */
  pillar?: Pillar | null;
  /** Every pillar it sits under; wins over `pillar`. Empty means unfiled. */
  pillars?: Pillar[];
  streamerName: string;
  description?: string;
  eventId?: string | null;
  streamerAvatarUrl?: string;
  /** Poster shown wherever the stream is listed before it goes live. */
  thumbnailUrl?: string;
  language?: string;
  tags?: string[];
  isPremium?: boolean;
  maturityRating?: "kids" | "pg" | "teen" | "mature";
  contentTags?: string[];
}

/** Returns the created stream and its one-time stream key. */
/**
 * What an operator puts into OBS. Both fields, because a key on its own is
 * useless: OBS wants Server and Stream Key and will not start without both.
 */
export interface IngestRung {
  label: string;
  resolution: string;
  videoKbps: number;
  audioKbps: number;
  premiumOnly: boolean;
  /** Exactly what the OBS Stream Key field wants for this rung. */
  streamKey: string;
}

export interface IngestDetails {
  kind: "manual" | "cloudflare" | "rtmp";
  /** OBS: Settings, Stream, Service Custom, Server. */
  server: string | null;
  /** OBS: Stream Key. */
  streamKey: string | null;
  srtUrl?: string | null;
  /** Where viewers watch. Empty until the ingest is provisioned. */
  hlsUrl: string;
  /** False when the key is stored as a hash and cannot be shown twice. */
  keyRetrievable: boolean;
  /**
   * One publish name per rung of the ladder, in the exact form OBS wants.
   * `<secret>` stands in when the key cannot be shown again.
   */
  rungs?: IngestRung[];
}

export async function adminCreateStream(
  input: CreateStreamInput & { ingestKind?: IngestDetails["kind"] },
): Promise<{
  id: string;
  ingest: IngestDetails;
  streamKey?: string;
  ingestError?: string | null;
  warning?: string | null;
}> {
  return apiSend("POST", "/api/admin/streams", input);
}

/**
 * Re-read the OBS settings for a stream that already exists.
 *
 * Create shows them once. An operator who closed that dialog, or who is setting
 * up a second encoder, had no way back to them.
 */
export async function adminGetStreamIngest(
  id: string,
): Promise<IngestDetails | null> {
  const res = await apiGet<{ ingest: IngestDetails }>(
    `/api/admin/streams/${encodeURIComponent(id)}/ingest`,
  );
  return res?.ingest ?? null;
}

export async function adminUpdateStream(
  id: string,
  patch: Partial<CreateStreamInput> & {
    isLive?: boolean;
    /** Promote this stream to the flagship. The API demotes the incumbent. */
    isMainChannel?: boolean;
    posterUrl?: string;
    tagline?: string;
    /** Force-end a broadcast, or bring one back on air. */
    endedAt?: string | null;
    /** Where the scheduled playout reads the file from. */
    playoutFilePath?: string | null;
    scheduledStartAt?: string | null;
    scheduledDurationMin?: number | null;
    /** The manifest viewers play, for a manually configured ingest. */
    hlsPath?: string;
    /** Seconds a broadcast survives losing its feed. 0 ends it immediately. */
    reconnectWindowSec?: number;
    /** Server makes the quality rungs from one input. */
    serverLadderEnabled?: boolean;
    /** Rung suffixes to make: _low, _mid, _hi, _fhd. */
    serverLadderRungs?: string[];
    /** Keep a replay of every broadcast. Never applies to the main channel. */
    replaysEnabled?: boolean;
  },
): Promise<{ stream: Stream }> {
  return apiSend("PATCH", `/api/admin/streams/${encodeURIComponent(id)}`, patch);
}

/* ── Restream destinations ──────────────────────────────────────────────── */

export interface RestreamDestination {
  id: string;
  streamId: string;
  platform: "twitch" | "youtube" | "kick" | "tiktok" | "custom";
  label: string;
  ingestUrl: string;
  /** Last four characters of the saved key. The key itself is write-only. */
  keyHint: string;
  enabled: boolean;
  lastStatus: "idle" | "starting" | "running" | "retrying" | "stopped" | "error";
  lastError: string | null;
  lastStartedAt: string | null;
  lastStatusAt: string | null;
}

export interface RestreamState {
  streamId: string;
  ingestKind: "manual" | "cloudflare" | "rtmp";
  isLive: boolean;
  capabilities: { keysStorable: boolean; agentConfigured: boolean; relayRunning: boolean; transcoderRunning: boolean };
  ladder: { enabled: boolean; rungs: string[]; inputServer: string };
  destinations: RestreamDestination[];
  presets: Array<{ platform: RestreamDestination["platform"]; label: string; ingestUrl: string; hint: string }>;
}

export async function adminGetRestream(streamId: string): Promise<RestreamState | null> {
  return apiGet<RestreamState>(`/api/admin/streams/${encodeURIComponent(streamId)}/restream`);
}

export async function adminAddDestination(
  streamId: string,
  input: { platform: RestreamDestination["platform"]; label?: string; ingestUrl?: string; streamKey: string; enabled?: boolean },
): Promise<{ destination: RestreamDestination }> {
  return apiSend("POST", `/api/admin/streams/${encodeURIComponent(streamId)}/restream`, input);
}

export async function adminUpdateDestination(
  streamId: string,
  destId: string,
  patch: { label?: string; ingestUrl?: string; enabled?: boolean; streamKey?: string },
): Promise<{ destination: RestreamDestination }> {
  return apiSend("PATCH", `/api/admin/streams/${encodeURIComponent(streamId)}/restream/${encodeURIComponent(destId)}`, patch);
}

export async function adminDeleteDestination(streamId: string, destId: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/streams/${encodeURIComponent(streamId)}/restream/${encodeURIComponent(destId)}`);
}

export async function adminDeleteStream(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/streams/${encodeURIComponent(id)}`);
}

export async function adminRestoreStream(
  id: string,
): Promise<{ isMainChannel: boolean }> {
  const res = await apiSend<{ isMainChannel?: boolean } | undefined>(
    "POST",
    `/api/admin/streams/${encodeURIComponent(id)}/restore`,
  );
  return { isMainChannel: Boolean(res?.isMainChannel) };
}

export async function adminForceEndStream(id: string): Promise<void> {
  await apiSend("POST", `/api/admin/streams/${encodeURIComponent(id)}/force-end`);
}

export async function adminRegenerateStreamKey(
  id: string,
): Promise<{ streamKey: string }> {
  return apiSend(
    "POST",
    `/api/admin/streams/${encodeURIComponent(id)}/regenerate-key`,
  );
}

/* ── Catalogue: games, teams, players, events ───────────────────────────── */

export async function adminListGames(): Promise<Game[]> {
  const res = await apiGet<{ games: Game[] } | Game[]>("/api/admin/games");
  return Array.isArray(res) ? res : (res?.games ?? []);
}

export async function adminCreateGame(input: Partial<Game>): Promise<Game> {
  return apiSend("POST", "/api/admin/games", input);
}

/**
 * `/api/admin/teams` is create-only. Listing goes through the public route,
 * which reads the same rows.
 */
export async function adminListTeams(): Promise<Team[]> {
  const res = await apiGet<Team[]>("/api/teams");
  return Array.isArray(res) ? res : [];
}

export async function adminCreateTeam(input: Partial<Team>): Promise<Team> {
  return apiSend("POST", "/api/admin/teams", input);
}

/** As with teams, the admin route is create-only. */
export async function adminListPlayers(): Promise<Player[]> {
  const res = await apiGet<Player[]>("/api/players");
  return Array.isArray(res) ? res : [];
}

export async function adminCreatePlayer(
  input: Partial<Player>,
): Promise<Player> {
  return apiSend("POST", "/api/admin/players", input);
}

/** As with teams, the admin route is create-only. */
/**
 * The catalogue is editable, and deletable when nothing points at the row.
 *
 * PATCH and DELETE have existed on all four of these routes since they were
 * written. The CMS called neither and told the operator that editing "is not
 * supported yet", which was true of the screen and never of the API. Deleting
 * is guarded server-side: a game with clips or recordings under it answers 409
 * naming them rather than cascading them into oblivion.
 */
export async function adminUpdateGame(
  id: string,
  patch: Partial<Game>,
): Promise<Game> {
  return apiSend("PATCH", `/api/admin/games/${encodeURIComponent(id)}`, patch);
}

export async function adminDeleteGame(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/games/${encodeURIComponent(id)}`);
}

export async function adminUpdateTeam(
  id: string,
  patch: Partial<Team>,
): Promise<Team> {
  return apiSend("PATCH", `/api/admin/teams/${encodeURIComponent(id)}`, patch);
}

export async function adminDeleteTeam(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/teams/${encodeURIComponent(id)}`);
}

export async function adminUpdatePlayer(
  id: string,
  patch: Partial<Player>,
): Promise<Player> {
  return apiSend("PATCH", `/api/admin/players/${encodeURIComponent(id)}`, patch);
}

export async function adminDeletePlayer(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/players/${encodeURIComponent(id)}`);
}

export async function adminUpdateEvent(
  id: string,
  patch: Partial<EsportsEvent>,
): Promise<EsportsEvent> {
  return apiSend("PATCH", `/api/admin/events/${encodeURIComponent(id)}`, patch);
}

export async function adminDeleteEvent(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/events/${encodeURIComponent(id)}`);
}

export async function adminListEvents(): Promise<EsportsEvent[]> {
  const res = await apiGet<EsportsEvent[]>("/api/events");
  return Array.isArray(res) ? res : [];
}

export async function adminCreateEvent(
  input: Partial<EsportsEvent>,
): Promise<EsportsEvent> {
  return apiSend("POST", "/api/admin/events", input);
}

/* ── VODs ───────────────────────────────────────────────────────────────── */

export async function adminListVods(
  opts: AdminListOptions = {},
): Promise<{ vods: Vod[]; total: number }> {
  const res = await apiGet<{ vods: Vod[]; total: number }>("/api/admin/vods", {
    deleted: opts.deleted,
    limit: opts.limit ?? 100,
    offset: opts.offset ?? 0,
  });
  return res ?? { vods: [], total: 0 };
}

export async function adminDeleteVod(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/vods/${encodeURIComponent(id)}`);
}

export async function adminRestoreVod(id: string): Promise<void> {
  await apiSend("POST", `/api/admin/vods/${encodeURIComponent(id)}/restore`);
}

/* ── Ads ────────────────────────────────────────────────────────────────── */

export async function adminListAds(): Promise<Ad[]> {
  const res = await apiGet<{ ads: Ad[] } | Ad[]>("/api/admin/ads");
  return Array.isArray(res) ? res : (res?.ads ?? []);
}

export async function adminCreateAd(input: Partial<Ad>): Promise<Ad> {
  return apiSend("POST", "/api/admin/ads", input);
}

export async function adminUpdateAd(
  id: string,
  patch: Partial<Ad>,
): Promise<Ad> {
  return apiSend("PATCH", `/api/admin/ads/${encodeURIComponent(id)}`, patch);
}

export async function adminDeleteAd(id: string): Promise<void> {
  await apiSend("DELETE", `/api/admin/ads/${encodeURIComponent(id)}`);
}

/* ── Polls ──────────────────────────────────────────────────────────────── */

export async function adminListPolls(): Promise<Poll[]> {
  const res = await apiGet<{ polls: Poll[] } | Poll[]>("/api/admin/polls");
  return Array.isArray(res) ? res : (res?.polls ?? []);
}

export async function adminClosePoll(id: string): Promise<void> {
  await apiSend("POST", `/api/polls/${encodeURIComponent(id)}/close`);
}

/* ── Orders, users, moderation ──────────────────────────────────────────── */

export async function adminListOrders(
  opts: AdminListOptions = {},
): Promise<{ orders: Order[]; total: number }> {
  const res = await apiGet<{ orders: Order[]; total: number }>(
    "/api/admin/orders",
    { limit: opts.limit ?? 100, offset: opts.offset ?? 0 },
  );
  return res ?? { orders: [], total: 0 };
}

export async function adminMarkOrderShipped(id: string): Promise<void> {
  await apiSend("POST", `/api/admin/orders/${encodeURIComponent(id)}/mark-shipped`);
}

/**
 * The rows carry more than a public `Profile`: the admin table needs the email,
 * whether the account is suspended, and when it was last seen.
 */
export type AdminUserRow = Profile & {
  email: string;
  emailVerified: boolean;
  suspended: boolean;
  lastActive: string | null;
  deletedAt: string | null;
};

export async function adminListUsers(
  opts: AdminListOptions & { q?: string; role?: string } = {},
): Promise<{ users: AdminUserRow[]; total: number }> {
  const res = await apiGet<{ users: AdminUserRow[]; total: number }>(
    "/api/admin/users",
    {
      // The endpoint reads `search`. This sent `q`, so typing in the admin
      // search box filtered nothing and quietly returned the unfiltered page.
      search: opts.q,
      role: opts.role,
      limit: opts.limit ?? 100,
      offset: opts.offset ?? 0,
    },
  );
  return res ?? { users: [], total: 0 };
}

export async function adminListReports(): Promise<
  Array<Record<string, unknown>>
> {
  const res = await apiGet<{ reports: Array<Record<string, unknown>> }>(
    "/api/admin/reports",
  );
  return res?.reports ?? [];
}

export interface ResolveReportResult {
  ok: boolean;
  status: string;
  /** True when the reported message was actually deleted. */
  removedMessage?: boolean;
  /** Who was banned, when the action was a ban. */
  bannedUserId?: string | null;
}

export async function adminResolveReport(
  id: string,
  action: string,
  opts?: { notes?: string; banHours?: number },
): Promise<ResolveReportResult> {
  return apiSend<ResolveReportResult>(
    "PATCH",
    `/api/admin/reports/${encodeURIComponent(id)}`,
    { action, ...opts },
  );
}

/* ── Reviews ────────────────────────────────────────────────────────────── */

export interface AdminReviewRow {
  id: string;
  targetTitle: string;
  targetPath: string | null;
  rating: number;
  body: string;
  status: "visible" | "hidden";
  hiddenReason: string | null;
  authorName: string;
  createdAt: string;
}

export async function adminListReviews(status?: "visible" | "hidden"): Promise<AdminReviewRow[]> {
  const res = await apiGet<{ data: AdminReviewRow[] }>("/api/admin/reviews", { status });
  return res?.data ?? [];
}

export async function adminModerateReview(
  id: string,
  status: "visible" | "hidden",
  reason?: string,
): Promise<void> {
  await apiSend("PATCH", `/api/admin/reviews/${encodeURIComponent(id)}`, { status, reason });
}

/* ── Products ───────────────────────────────────────────────────────────── */

export async function adminListProducts(): Promise<Product[]> {
  // There is no admin-only products route; the public list is the same rows.
  const res = await apiGet<Product[]>("/api/products");
  return Array.isArray(res) ? res : [];
}

/* ── Feature flags ──────────────────────────────────────────────────────── */

/** The endpoint returns a bare array, not a wrapper. */
export async function adminListFlags(): Promise<FeatureFlag[]> {
  const data = await apiGet<FeatureFlag[]>("/api/admin/feature-flags");
  return Array.isArray(data) ? data : [];
}

export async function adminSetFlag(
  key: string,
  enabled: boolean,
): Promise<void> {
  await apiSend("PATCH", `/api/admin/feature-flags/${encodeURIComponent(key)}`, {
    enabled,
  });
}

/* ── Analytics ──────────────────────────────────────────────────────────── */

export async function adminOverview(): Promise<Record<string, unknown> | null> {
  return apiGet<Record<string, unknown>>("/api/admin/analytics/overview");
}

/**
 * Change an account's platform role.
 *
 * Takes the whole ladder, not the four roles the roster screen used to offer:
 * `moderator`, `support_admin` and `finance_admin` are checked by guards all
 * over the API and were unassignable from the dashboard, which made them
 * theoretical.
 *
 * The API refuses to demote yourself, to grant above your own tier, and to
 * demote the last account that can administer the platform.
 */
export async function adminSetUserRole(
  userId: string,
  role: PlatformRole,
): Promise<{ outcome?: "invited"; emailed?: boolean }> {
  return apiSend("PATCH", "/api/admin/users", { userId, role });
}

/**
 * Suspend an account, or lift a suspension.
 *
 * Suspension is a sanction record rather than a column, so lifting one deletes
 * the active sanction instead of setting a flag back to false.
 */
export async function adminSuspendUser(
  userId: string,
  reason = "Suspended by an administrator",
): Promise<void> {
  await apiSend("POST", `/api/admin/users/${encodeURIComponent(userId)}/sanction`, {
    kind: "suspended",
    reason,
  });
}

export async function adminLiftSanction(
  userId: string,
  sanctionId: string,
): Promise<void> {
  await apiSend(
    "DELETE",
    `/api/admin/users/${encodeURIComponent(userId)}/sanction/${encodeURIComponent(sanctionId)}`,
  );
}

export interface AdminOverviewMetrics {
  liveStreams: number;
  todaySignups: number;
  activePremiumSubs: number;
  mrrNgn: number;
}

/** Real counts out of Postgres: live streams, signups today, active subs, MRR. */
export async function adminOverviewMetrics(): Promise<AdminOverviewMetrics> {
  return (
    (await apiGet<AdminOverviewMetrics>("/api/admin/analytics/overview")) ?? {
      liveStreams: 0,
      todaySignups: 0,
      activePremiumSubs: 0,
      mrrNgn: 0,
    }
  );
}

/**
 * Daily view counts. The endpoint returns `{ date, views }` where date is
 * YYYY-MM-DD; `day` is carried alongside so chart components that key on either
 * name work without a mapping step at each call site.
 */
export async function adminViewsOverTime(
  days = 30,
): Promise<Array<{ date: string; day: string; views: number }>> {
  const data = await apiGet<Array<{ date: string; views: number }>>(
    "/api/admin/analytics/views",
    { days },
  );
  return Array.isArray(data)
    ? data.map((p) => ({ ...p, day: p.date }))
    : [];
}

export interface AdminSanction {
  id: string;
  userId: string;
  kind: string;
  reason: string;
  createdAt: string;
  expiresAt: string | null;
  liftedAt: string | null;
}

/** Active and historical sanctions: suspensions, bans, chat bans. */
export async function adminListSanctions(): Promise<AdminSanction[]> {
  const res = await apiGet<{ sanctions: AdminSanction[] }>("/api/admin/sanctions");
  return res?.sanctions ?? [];
}

/* ── Analytics ──────────────────────────────────────────────────────────── */

export interface AdminRevenuePoint {
  month: string;
  ngn: number;
}

export async function adminRevenueByMonth(
  months = 6,
): Promise<AdminRevenuePoint[]> {
  const d = await apiGet<AdminRevenuePoint[]>("/api/admin/analytics/revenue", {
    months,
  });
  return Array.isArray(d) ? d : [];
}

export async function adminRetention(weeks = 8): Promise<{
  cohorts: { weekStart: string; size: number }[];
  matrix: number[][];
}> {
  return (
    (await apiGet<{
      cohorts: { weekStart: string; size: number }[];
      matrix: number[][];
    }>("/api/admin/analytics/retention", { weeks })) ?? { cohorts: [], matrix: [] }
  );
}

export async function adminTopVods(
  limit = 10,
): Promise<Array<{ id: string; title: string; viewCount: number }>> {
  const d = await apiGet<Array<{ id: string; title: string; viewCount: number }>>(
    "/api/admin/analytics/top-vods",
    { limit },
  );
  return Array.isArray(d) ? d : [];
}

export async function adminConversion(): Promise<{
  totalUsers: number;
  convertedUsers: number;
  pct: number;
}> {
  return (
    (await apiGet<{ totalUsers: number; convertedUsers: number; pct: number }>(
      "/api/admin/analytics/conversion",
    )) ?? { totalUsers: 0, convertedUsers: 0, pct: 0 }
  );
}

/**
 * Create a poll on a stream. Polls belong to a stream, not to the platform, and
 * the endpoint takes an absolute `closesAt` rather than a duration.
 */
export async function adminCreatePoll(
  streamId: string,
  input: {
    question: string;
    options: string[];
    durationMinutes: number;
    whoCanVote?: "signed_in" | "subscribers";
    showResultsLive?: boolean;
    showWinnerOnStream?: boolean;
    allowVoteChange?: boolean;
  },
): Promise<Poll> {
  const closesAt = new Date(
    Date.now() + input.durationMinutes * 60_000,
  ).toISOString();
  const res = await apiSend<{ poll: Poll } | Poll>(
    "POST",
    `/api/streams/${encodeURIComponent(streamId)}/polls`,
    {
      question: input.question,
      options: input.options.map((label, i) => ({ id: `opt_${i}`, label })),
      closesAt,
      whoCanVote: input.whoCanVote ?? "signed_in",
      showResultsLive: input.showResultsLive ?? true,
      showWinnerOnStream: input.showWinnerOnStream ?? false,
      allowVoteChange: input.allowVoteChange ?? false,
    },
  );
  return (res as { poll?: Poll })?.poll ?? (res as Poll);
}

/**
 * The saved templates, so the editor opens what was written last.
 *
 * It opened the built-in default every time, so an operator edited, was told it
 * saved, came back and found their words replaced by the shipped text. Two
 * plausible readings of that, "it did not save" and "somebody overwrote me",
 * and both are wrong.
 */
export async function adminListEmailTemplates(): Promise<
  { key: string; label: string; body: string; updatedAt: string }[]
> {
  const res = await apiGet<{ templates: { key: string; label: string; body: string; updatedAt: string }[] }>(
    "/api/admin/email-templates",
  );
  return res?.templates ?? [];
}

export async function adminSaveEmailTemplate(
  key: string,
  subject: string,
  body: string,
): Promise<{ savedAt: string }> {
  return apiSend("PUT", `/api/admin/email-templates/${encodeURIComponent(key)}`, {
    subject,
    body,
  });
}

/* ── Per-video analytics ────────────────────────────────────────────────── */

export interface AdminVideoSummary {
  type: "vod" | "episode";
  id: string;
  title: string;
  thumbnailUrl: string;
  durationSec: number;
  publishedAt: string | null;
  views: number;
  watchTimeSec: number;
  avgPercentViewed: number;
}

export interface AdminVideoAnalytics {
  video: {
    type: "vod" | "episode";
    id: string;
    title: string;
    thumbnailUrl: string;
    durationSec: number;
    publishedAt: string | null;
  };
  views: number;
  uniqueViewers: number;
  signedOutViews: number;
  watchTimeSec: number;
  avgViewDurationSec: number;
  avgPercentViewed: number;
  completionRate: number;
  likes: number;
  retention: number[];
  viewsByDay: { date: string; views: number }[];
  topCountries: { country: string; views: number }[];
  devices: { device: string; views: number }[];
}

/**
 * Either a preset number of days or a chosen window, never both.
 *
 * A union rather than three optional fields, because `{ days: 7, from: "..." }`
 * has no meaning and the screen should not be able to express it.
 */
export type AdminAnalyticsRange =
  | { days: number }
  | { from: string; to?: string };

export async function adminVideoSummaries(
  range: AdminAnalyticsRange = { days: 28 },
): Promise<AdminVideoSummary[]> {
  const res = await apiGet<{ videos: AdminVideoSummary[] }>(
    "/api/admin/video-analytics",
    { ...range },
  );
  return res?.videos ?? [];
}

export async function adminVideoAnalytics(
  type: "vod" | "episode",
  id: string,
  range: AdminAnalyticsRange = { days: 28 },
): Promise<AdminVideoAnalytics | null> {
  return apiGet<AdminVideoAnalytics>("/api/admin/video-analytics", {
    type,
    id,
    ...range,
  });
}

/* ── Admin landing page ─────────────────────────────────────────────────── */

export interface AdminOverviewData {
  liveStreams: number;
  liveViewers: number;
  viewsToday: number;
  viewsYesterday: number;
  watchTimeSec7d: number;
  signupsToday: number;
  signups7d: number;
  activePremiumSubs: number;
  mrrNgn: number;
  revenueThisMonthNgn: number;
  viewsByDay: { date: string; views: number }[];
  attention: {
    id: string;
    tone: "red" | "amber";
    title: string;
    body: string;
    href: string;
  }[];
}

export async function adminOverviewPage(): Promise<AdminOverviewData | null> {
  return apiGet<AdminOverviewData>("/api/admin/overview");
}

/* ── Branding ───────────────────────────────────────────────────────────── */

export interface Branding {
  siteName: string;
  tagline: string;
  logoUrl: string;
}

export async function readBranding(): Promise<Branding> {
  const res = await apiGet<Branding>("/api/admin/branding");
  return (
    res ?? { siteName: "EVO TV", tagline: "", logoUrl: "" }
  );
}

export async function writeBranding(branding: Branding): Promise<Branding> {
  const res = await apiSend<Branding>("PUT", "/api/admin/branding", branding);
  return res ?? branding;
}

/* ── Discount codes ─────────────────────────────────────────────────────── */

export interface AdminDiscountCode {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  value: number;
  minOrderNgn: number | null;
  startsAt: string | null;
  endsAt: string | null;
  maxUses: number | null;
  maxUsesPerUser: number | null;
  active: boolean;
  createdAt: string;
  uses: number;
  /** Late payments honoured after the code had no use left. */
  overLimit: number;
}

export interface AdminDiscountRedemption {
  id: string;
  orderId: string;
  orderStatus: string;
  totalNgn: number;
  amountOffNgn: number;
  createdAt: string;
  userName: string | null;
  userEmail: string;
  overLimit: boolean;
}

export type AdminDiscountInput = Omit<AdminDiscountCode, "id" | "code" | "createdAt" | "uses" | "overLimit">;

export async function adminListDiscounts(): Promise<AdminDiscountCode[]> {
  const res = await apiGet<{ discounts: AdminDiscountCode[] }>("/api/admin/discounts");
  return res?.discounts ?? [];
}

export async function adminListRedemptions(id: string): Promise<AdminDiscountRedemption[]> {
  const res = await apiGet<{ redemptions: AdminDiscountRedemption[] }>(
    `/api/admin/discounts/${encodeURIComponent(id)}`,
  );
  return res?.redemptions ?? [];
}

export async function adminCreateDiscount(input: AdminDiscountInput & { code: string }): Promise<void> {
  await apiSend("POST", "/api/admin/discounts", input);
}

export async function adminUpdateDiscount(id: string, patch: Partial<AdminDiscountInput>): Promise<void> {
  await apiSend("PATCH", `/api/admin/discounts/${encodeURIComponent(id)}`, patch);
}
