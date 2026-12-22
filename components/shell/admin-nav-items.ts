import {
  BarChart3,
  Eye,
  Fingerprint,
  Key,
  Landmark,
  Bell,
  CalendarRange,
  Film,
  CreditCard,
  LayoutDashboard,
  Megaphone,
  Radio,
  ClipboardText,
  Settings,
  SlidersHorizontal,
  Store,
  Shield,
  ShoppingBag,
  Tag,
  Tv,
  Users,
  Vote,
  type Icon,
} from "@/components/icons";

import { hasAnyCapability, PLAYOUT_PLANNING, type CapabilityNeed } from "@/lib/auth/capabilities";

export interface AdminNavItem {
  href: string;
  label: string;
  Icon: Icon;
  /** Only `/admin` itself needs an exact match, or it lights up on every page. */
  exact?: boolean;
  /**
   * The room this section belongs to. Defaults to `roster`, which only admins
   * and above hold, so a new entry is private until somebody says otherwise.
   *
   * Filtering the nav is a courtesy, not a control: the API checks the same
   * table on every route. What it prevents is a programmer clicking Orders and
   * being told off for it.
   */
  capability?: CapabilityNeed;
  /**
   * Sections that belong under this one.
   *
   * Orders are the shop's orders and subscriptions are part of billing, so
   * they read as three unrelated top-level entries when they are two subjects.
   * A child inherits nothing: it carries its own capability, because reading
   * orders is a support job and changing prices is not.
   */
  children?: AdminNavItem[];
}

/**
 * The admin navigation, in one list.
 *
 * It used to live inside the desktop sidebar, which is `hidden md:flex`. That
 * meant a phone got no navigation at all: not a collapsed one, not a hamburger,
 * nothing. Every /admin page below the md breakpoint was a dead end you could
 * only leave by editing the URL. Two components now render this same list, one
 * for each viewport, so a route added here appears in both.
 */
export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  // Overview is the analytics dashboard, and every analytics endpoint behind it
  // is admin-gated. Listing it for support would be listing a page of errors.
  // Overview is the analytics dashboard and every endpoint behind it is
  // admin-gated, so it stays in the roster room rather than being a page of
  // errors for everybody else.
  { href: "/admin", label: "Overview", Icon: LayoutDashboard, exact: true },
  { href: "/admin/content", label: "Content", Icon: Tv, capability: "editorial" },
  {
    href: "/admin/schedule",
    label: "Schedule",
    Icon: CalendarRange,
    capability: "editorial",
    children: [
      { href: "/admin/schedule/channel", label: "Channel schedule", Icon: CalendarRange, capability: PLAYOUT_PLANNING },
      { href: "/admin/schedule/library", label: "Media library", Icon: Film, capability: PLAYOUT_PLANNING },
    ],
  },
  {
    href: "/admin/streams",
    label: "Streams",
    Icon: Radio,
    capability: "broadcast",
    children: [
      {
        href: "/admin/streams/setup",
        label: "Encoder setup",
        Icon: SlidersHorizontal,
        capability: "broadcast",
      },
      {
        href: "/admin/streams/playout",
        label: "Playout keys",
        Icon: Key,
        capability: "broadcast",
      },
    ],
  },
  { href: "/admin/polls", label: "Polls", Icon: Vote, capability: "editorial" },
  { href: "/admin/announcements", label: "Announcements", Icon: Bell, capability: "editorial" },
  { href: "/admin/ads", label: "Ads", Icon: Megaphone, capability: "commerce" },
  { href: "/admin/users", label: "Users & roles", Icon: Users, capability: "support" },
  { href: "/admin/analytics", label: "Analytics", Icon: BarChart3 },
  {
    href: "/admin/shop",
    label: "Shop",
    Icon: Store,
    capability: "commerce",
    children: [
      {
        href: "/admin/orders",
        label: "Orders",
        Icon: ShoppingBag,
        capability: "support",
      },
      {
        href: "/admin/discounts",
        label: "Discounts",
        Icon: Tag,
        capability: "commerce",
      },
    ],
  },
  { href: "/admin/moderation", label: "Moderation", Icon: Shield, capability: "community" },
  /*
   * Billing keeps Subscriptions under it, at the owner's ask.
   *
   * It briefly left the sidebar because it rendered "Coming soon" and nothing
   * else, which made the entry a door to a wall. The answer was the page, not
   * the grouping: it now says where money actually comes in, with the real
   * numbers, and says plainly that USSD is not built. Forensic went the same
   * way: the watermarking it promised is not built, but the sign-in trail it
   * sits on has been recorded since August and nothing was reading it.
   */
  {
    href: "/admin/billing",
    label: "Billing & USSD",
    Icon: Landmark,
    capability: "commerce",
    children: [
      {
        href: "/admin/subscriptions",
        label: "Subscriptions",
        Icon: CreditCard,
        capability: "commerce",
      },
    ],
  },
  { href: "/admin/forensic", label: "Sign-in forensics", Icon: Fingerprint, capability: "broadcast" },
  { href: "/admin/restream-watch", label: "Restream watch", Icon: Eye, capability: "broadcast" },
  { href: "/admin/audit", label: "Audit log", Icon: ClipboardText, capability: "roster" },
  { href: "/admin/settings", label: "Settings", Icon: Settings },
];

/** The sections a role may open, in nav order. */
export function adminNavFor(role: string | null | undefined): AdminNavItem[] {
  const out: AdminNavItem[] = [];
  for (const item of ADMIN_NAV_ITEMS) {
    // A child is filtered on its own capability: a support role sees Orders under a Shop
    // entry it cannot open, which would be a door to nowhere.
    const children = item.children?.filter((child) => hasAnyCapability(role, child.capability ?? "roster"));
    if (hasAnyCapability(role, item.capability ?? "roster")) {
      out.push(item.children ? { ...item, children } : item);
    } else if (children && children.length > 0) {
      // The role cannot open the parent's own page but can open some of what sits under it
      // (a broadcast operator and the channel schedule): the entry stays and leads to its first child.
      out.push({ ...item, href: children[0].href, children });
    }
  }
  return out;
}

/** Every entry, parents and children, for the "what is this page called" lookup. */
export function flattenNav(items: AdminNavItem[]): AdminNavItem[] {
  return items.flatMap((item) => [item, ...(item.children ?? [])]);
}

/** Shared so the sidebar and the drawer cannot disagree about what is active. */
export function isAdminNavItemActive(
  item: AdminNavItem,
  pathname: string | null,
): boolean {
  if (!pathname) return false;
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(item.href + "/");
}

/** The label for the current route, used as the mobile bar's title. */
export function adminNavTitle(pathname: string | null): string {
  // Longest href first, so /admin/users/roles prefers "Users & roles" over the
  // exact-match Overview entry.
  const match = [...flattenNav(ADMIN_NAV_ITEMS)]
    .sort((a, b) => b.href.length - a.href.length)
    .find((item) => isAdminNavItemActive(item, pathname));
  return match?.label ?? "Admin";
}
