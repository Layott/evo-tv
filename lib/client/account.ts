import type { PlanState } from "@/lib/api/subscriptions";
import type { Entitlements } from "@/lib/api/entitlements";
import type { PlanChange } from "@/lib/subscriptions/change";
import type {
  EsportsEvent,
  Follow,
  FollowTarget,
  Game,
  NotificationItem,
  Order,
  Player,
  Profile,
  Stream,
  Subscription,
  Team,
  UserPrefs,
  Vod,
} from "@/lib/types";
import { apiGet, apiList, apiSend } from "./_fetch";

/**
 * Mirrors the interface in `lib/api/search.ts`, redeclared here because that
 * module is `server-only` and must not appear in a client import graph.
 */
export interface SearchResults {
  games: Game[];
  teams: Team[];
  players: Player[];
  events: EsportsEvent[];
  streams: Stream[];
  vods: Vod[];
}

/**
 * The signed-in user: profile, follows, notifications, orders, subscription,
 * plus global search.
 *
 * The old mock took a `userId` on almost every call. The real endpoints resolve
 * the session cookie server-side instead, so those arguments are accepted and
 * ignored rather than removed: keeping the signature identical is what lets a
 * page swap over by changing one import line.
 */

/* ── Profile ────────────────────────────────────────────────────────────── */

/**
 * Shape of `/api/users/me`. Deliberately spelled out: it is Better-Auth's user
 * row plus a few profile columns, and it does not match `Profile`.
 */
interface MeResponse {
  id: string;
  email?: string;
  name?: string | null;
  handle?: string | null;
  image?: string | null;
  role?: string;
  bio?: string;
  country?: string;
  onboardedAt?: string | null;
  createdAt?: string | null;
}

export async function getCurrentUser(): Promise<Profile | null> {
  const res = await apiGet<{ user: MeResponse }>("/api/users/me");
  const u = res?.user;
  if (!u) return null;

  /*
   * Map, do not cast.
   *
   * This did `res.user as Profile`, and the two shapes disagree on the two
   * fields most visible to a user: the endpoint returns Better-Auth's `image`
   * and `name`, while `Profile` reads `avatarUrl` and `displayName`. So
   * `profile.avatarUrl` was undefined, every avatar rendered as
   * `<img src="">`, and uploading a new picture changed nothing on screen
   * because the field being read was never populated in the first place.
   *
   * A cast asserts a shape rather than producing one, which is why TypeScript
   * had nothing to say about it.
   */
  return {
    id: u.id,
    handle: u.handle ?? "",
    // The endpoint has always returned this; the mapping dropped it, which is
    // why the settings screen fabricated an address from the handle.
    email: u.email ?? "",
    displayName: u.name ?? u.handle ?? "",
    avatarUrl: u.image ?? "",
    bio: u.bio ?? "",
    role: (u.role as Profile["role"]) ?? "user",
    country: u.country ?? "NG",
    onboardedAt: u.onboardedAt ?? null,
    createdAt: u.createdAt ?? "",
  };
}

export async function getUserByHandle(handle: string): Promise<Profile | null> {
  return apiGet<Profile>(`/api/users/${encodeURIComponent(handle)}`);
}

/**
 * There is no by-id endpoint; handles are the public identifier. Call sites that
 * hold an id and not a handle get null rather than a wrong profile.
 */
export async function getUserById(id: string): Promise<Profile | null> {
  return apiGet<Profile>(`/api/users/${encodeURIComponent(id)}`);
}

export async function getUserPrefs(
  _userId?: string,
): Promise<UserPrefs | null> {
  return apiGet<UserPrefs>("/api/users/me/prefs");
}

export async function updateUserPrefs(
  prefs: Partial<UserPrefs>,
): Promise<UserPrefs | null> {
  return apiSend<UserPrefs>("PATCH", "/api/users/me/prefs", prefs);
}

/**
 * No endpoint searches users. `/api/search` covers games, teams, players,
 * events, streams and VODs only, and there is deliberately no public directory
 * of accounts. Returns empty rather than pretending.
 */
export async function searchUsers(_query: string): Promise<Profile[]> {
  return [];
}

export async function requestDataExport(
  _userId?: string,
): Promise<{ ticketId: string }> {
  return apiSend<{ ticketId: string }>("POST", "/api/users/me/export");
}

/* ── Follows ────────────────────────────────────────────────────────────── */

export async function listFollows(_userId?: string): Promise<Follow[]> {
  const res = await apiGet<{ follows: Follow[] }>("/api/follows");
  return res?.follows ?? [];
}

export async function isFollowing(
  _userId: string,
  targetId: string,
): Promise<boolean> {
  const follows = await listFollows();
  return follows.some(
    (f) => f.targetId === targetId || (f as { channelId?: string }).channelId === targetId,
  );
}

export async function toggleFollow(
  _userId: string,
  targetId: string,
  targetType: FollowTarget = "streamer",
): Promise<boolean> {
  const res = await apiSend<{ following: boolean }>("POST", "/api/follows", {
    targetId,
    targetType,
  });
  return res?.following ?? false;
}

/* ── Notifications ──────────────────────────────────────────────────────── */

export async function listNotifications(
  _userId?: string,
): Promise<NotificationItem[]> {
  const res = await apiGet<{ items: NotificationItem[]; unread: number }>(
    "/api/notifications",
  );
  return res?.items ?? [];
}

/** The endpoint already counts unread, so this does not re-derive it. */
export async function countUnread(_userId?: string): Promise<number> {
  const res = await apiGet<{ items: NotificationItem[]; unread: number }>(
    "/api/notifications",
  );
  return res?.unread ?? 0;
}

export async function markAsRead(id: string): Promise<void> {
  await apiSend<void>("POST", `/api/notifications/${encodeURIComponent(id)}/read`);
}

/** POST to the collection marks every notification read in one request. */
export async function markAllAsRead(_userId?: string): Promise<void> {
  await apiSend<void>("POST", "/api/notifications");
}

/* ── Commerce ───────────────────────────────────────────────────────────── */

export async function listOrdersForUser(_userId?: string): Promise<Order[]> {
  const res = await apiGet<{ orders: Order[] }>("/api/orders");
  return res?.orders ?? [];
}

export async function getOrderById(id: string): Promise<Order | null> {
  return apiGet<Order>(`/api/orders/${encodeURIComponent(id)}`);
}

export async function getActiveSubscription(
  _userId?: string,
): Promise<Subscription | null> {
  const res = await apiGet<{ subscription: Subscription | null }>(
    "/api/subscriptions/me",
  );
  return res?.subscription ?? null;
}

/** The viewer's plan, what is charged next and what follows; with `plan`, what buying it would do. */
export async function getPlanState(plan?: string): Promise<(PlanState & { change?: PlanChange }) | null> {
  return apiGet<PlanState & { change?: PlanChange }>("/api/subscriptions/me", { plan });
}

/** What the server says this viewer's plan unlocks. */
export async function getMyEntitlements(): Promise<Entitlements | null> {
  return apiGet<Entitlements>("/api/me/entitlements");
}

export async function listSubscriptionsForUser(
  _userId?: string,
): Promise<Subscription[]> {
  const active = await getActiveSubscription();
  return active ? [active] : [];
}

/* ── Search ─────────────────────────────────────────────────────────────── */

export async function globalSearch(query: string): Promise<SearchResults> {
  const empty: SearchResults = {
    games: [],
    teams: [],
    players: [],
    events: [],
    streams: [],
    vods: [],
  };
  if (!query.trim()) return empty;
  return (await apiGet<SearchResults>("/api/search", { q: query })) ?? empty;
}

export async function searchSuggestions(
  query: string,
  limit = 8,
): Promise<string[]> {
  if (!query.trim()) return [];
  return apiList<string>("/api/search", { q: query, suggest: 1, limit });
}

/**
 * Account deletion is a GDPR erasure request, not an immediate delete: the
 * `gdpr-purge` cron does the work on its next run. The endpoint records the
 * request and returns when it is scheduled for.
 */
export async function requestAccountDeletion(
  _userId?: string,
): Promise<{ scheduledForIso: string }> {
  return apiSend<{ scheduledForIso: string }>("POST", "/api/users/me/export", {
    erase: true,
  });
}

/* ── Checkout ───────────────────────────────────────────────────────────── */

export interface ShippingAddress {
  fullName: string;
  phone: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  country: string;
}

export interface CreateOrderResult {
  order: Order;
  /** Where the provider wants the buyer sent to pay. */
  redirectUrl: string;
  reference: string;
}

/**
 * Place a shop order and start its payment.
 *
 * The server prices the order from the products table; the client sends ids and
 * quantities only. That is deliberate and worth keeping: the previous checkout
 * computed a total in the browser and wrote the result straight into
 * localStorage, so the "price paid" was whatever the page felt like.
 */
export async function createOrder(input: {
  items: Array<{ productId: string; variantId?: string | null; qty: number }>;
  shipping: ShippingAddress;
  discountCode?: string;
  /** One per order being placed, so a double tap cannot place two. */
  idempotencyKey: string;
}): Promise<CreateOrderResult> {
  return apiSend<CreateOrderResult>(
    "POST",
    "/api/orders",
    { items: input.items, shipping: input.shipping, discountCode: input.discountCode },
    { "idempotency-key": input.idempotencyKey },
  );
}

export type QuoteLine = { productId: string; variantId?: string | null; qty: number };

export interface CartQuote {
  subtotalNgn: number;
  shippingNgn: number;
  discountNgn: number;
  totalNgn: number;
  /** Set only when the typed code was accepted. */
  discountCode: string | null;
}

/** A refusal is an answer here, not an exception: the screen prints its sentence. */
export async function quoteCart(
  items: QuoteLine[],
  discountCode?: string,
): Promise<{ ok: true; quote: CartQuote } | { ok: false; code: string; message: string }> {
  const res = await fetch("/api/orders/quote", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ items, discountCode }),
  });
  const body = (await res.json().catch(() => null)) as
    | { data?: CartQuote; code?: string; message?: string }
    | null;
  if (res.ok && body?.data) return { ok: true, quote: body.data };
  return {
    ok: false,
    code: body?.code ?? "SERVER_ERROR",
    message: body?.message ?? "We could not work out your total. Try again.",
  };
}

export interface StartSubscriptionResult {
  provider: string;
  redirectUrl: string;
  reference: string;
  amountNgn: number;
  plan: string;
  planName: string;
}

/**
 * Start a subscription payment for a tier id.
 *
 * The amount comes back from the server, priced off the same ladder the pricing
 * page renders, so nothing here decides what a plan costs.
 */
export async function startSubscription(
  plan: string,
  autoRenew: boolean,
): Promise<StartSubscriptionResult> {
  return apiSend<StartSubscriptionResult>("POST", "/api/payments/init", { plan, autoRenew });
}

/** Also turns off automatic renewal. Throws with the server's sentence. */
export async function cancelMySubscription(): Promise<void> {
  await apiSend("POST", "/api/subscriptions/cancel");
}
