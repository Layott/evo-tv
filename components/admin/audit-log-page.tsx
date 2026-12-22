"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { DataTable, type DataColumn } from "@/components/admin/data-table";
import { PageHeader } from "@/components/admin/page-header";
import { HowTo } from "@/components/admin/how-to";
import { StatusBadge } from "@/components/admin/status-badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SECTIONS } from "@/lib/auth/capabilities";
import { ASSIGNABLE_ROLES, roleLabel } from "@/lib/auth/role-catalog";
import { pillarsLabel, pillarsOf } from "@/lib/pillars";

/**
 * Who did what, in which section, and what the value was before.
 *
 * The log has existed since August and had no screen: reading it meant curling
 * an endpoint. It also recorded only actor, action and target, so "who changed
 * the price" was answerable and "what was it before" was not.
 *
 * A row expands to the fields that actually moved. Only the changed ones are
 * stored, so this is the whole change rather than two copies of a record with
 * the difference buried in it.
 */
interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  capability: string | null;
  action: string;
  targetType: string;
  targetId: string;
  /** What the target is called now, or null when it no longer exists. */
  targetName: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string | null;
  userAgent: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

const VERBS: Record<string, string> = {
  create: "Created",
  create_with_episode: "Created, with an episode",
  update: "Edited",
  delete: "Deleted",
  restore: "Restored",
  grant: "Granted",
  resend: "Sent again",
  revoke: "Revoked",
  accept: "Accepted",
  approve: "Approved",
  ban: "Banned",
  remove: "Removed",
  escalate: "Escalated",
  dismissed: "Dismissed",
  resolved: "Resolved",
  schedule_update: "Rescheduled",
};

const SUBJECTS: Record<string, string> = {
  show: "show",
  stream: "stream",
  vod: "video",
  clip: "clip",
  episode: "episode",
  role: "role",
  role_invitation: "role invitation",
  ad: "ad",
  report: "report",
  order: "order",
  product: "product",
  game: "game",
  event: "event",
  chat: "chat message",
  chat_rules: "chat rules",
  email_template: "email template",
  feature_flag: "feature flag",
  epg: "schedule slot",
  branding: "branding",
  season: "season",
  subscription: "subscription",
  channel: "channel",
  playout: "playout",
  uploads: "uploads",
  announcement: "announcement",
  user: "account",
};

function subjectFor(subject: string): string {
  return SUBJECTS[subject] ?? subject.replace(/_/g, " ");
}

/** The fields a row recorded: both sides, since a delete keeps only `before`. */
function changedKeys(entry: Pick<AuditEntry, "before" | "after">): string[] {
  return Array.from(
    new Set([...Object.keys(entry.after ?? {}), ...Object.keys(entry.before ?? {})]),
  );
}

/**
 * `show.update` as a sentence.
 *
 * The log is read by people deciding whether something was meant, and a
 * dotted identifier is a thing to decode before that can start.
 */
function actionLabel(action: string, targetType?: string): string {
  const [subject, verb] = action.split(".");
  // Old rows wrote the bare verb ("create") and kept the subject in the target
  // type; read them as "<verb> <subject>" so they still say what happened.
  if (!verb) {
    return targetType && VERBS[action] ? `${VERBS[action]} ${subjectFor(targetType)}` : action;
  }
  // A subject nobody mapped still reads as words rather than a column name:
  // the log showed "Edited chat_rules" until this was here.
  const subjectLabel = subjectFor(subject);
  return `${VERBS[verb] ?? verb} ${subjectLabel}`;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Column names as the screens write them.
 *
 * `reconnectWindowSec` is a column. "If the feed drops" is what the person who
 * changed it saw, and matching the log to the screen is what makes it readable
 * by somebody who was not the one who changed it.
 */
const FIELD_LABELS: Record<string, string> = {
  reconnectWindowSec: "If the feed drops",
  replaysEnabled: "Save replays",
  autoRenew: "Renews automatically",
  accessDays: "Days of access (blank is forever)",
  includesReplay: "Includes the replay",
  includedFor: "Members who watch without buying",
  sortOrder: "Order",
  label: "Name",
  nextChargeAt: "Next charge",
  streamId: "Channel",
  maturityRating: "Maturity rating",
  isPremium: "Behind the paywall",
  publishAt: "Goes live",
  premiereAt: "Premiere",
  scheduledStartAt: "Scheduled start",
  scheduledDurationMin: "Scheduled length",
  playoutFilePath: "Playout file",
  inPointMs: "Starts playing at (ms)",
  outPointMs: "Stops playing at (ms, 0 is the end)",
  fileId: "Library file",
  thumbnailUrl: "Thumbnail",
  hlsPath: "Video file",
  streamerName: "Streamer",
  pillar: "Pillar",
  pillars: "Pillars",
  role: "Role",
  invitation: "Invitation",
  invitedBy: "Invited by",
  status: "Status",
  hiddenReason: "Reason hidden",
  title: "Title",
  slug: "Address",
  weight: "Weight",
  active: "Active",
  clickUrl: "Click-through",
  mediaUrl: "Creative",
  placement: "Where it shows",
  advertiser: "Advertiser",
  startAt: "Starts",
  endAt: "Ends",

  // The channel's rhythm, as the Ads screen words it.
  adIntervalMin: "Ad break every",
  adMaxSec: "Longest an ad holds",
  overlayIntervalMin: "Lower third every",
  overlayDurationSec: "Lower third holds for",
  fillerOnDrop: "Cover a dropped feed",
  lowerThirdStyles: "Lower thirds in rotation",
  upNextStyles: "Full-screen cards in rotation",
  upNextLeadMin: "Full-screen card, minutes before",
  upNextSec: "Full-screen card holds for",
  lowerThird: "Lower third",
  upNext: "Full-screen card",
  designs: "Designs in order",
  times: "Times it goes up",
  everyMin: "Minutes between appearances",
  durationSec: "How long it stays",
  holdSec: "How long it holds",
  leadMin: "First one, minutes before",
  mode: "How often",
  url: "Artwork address",
  version: "Settings format",
  enabled: "Switched on",

  // Broadcast state.
  isLive: "On air",
  endedAt: "Ended",
  viewerCount: "Viewers at the time",
  deletedAt: "Deleted",
  suspendedAt: "Suspended",
  suspendedReason: "Suspension reason",
  nowAiringTitle: "On air now",
  nowAiringTargetId: "Programme",

  // Moderation, where the words themselves are the record.
  body: "The message",
  isPinned: "Pinned",
  isDeleted: "Removed",
  chatBanned: "Banned from chat",
  timedOut: "Timed out",
  messageRemoved: "Message removed with it",
  expiresAt: "Expires",
  sessionsRevoked: "Sessions kicked",
  reason: "Reason",

  // Discount codes.
  code: "Code",
  kind: "Discount type",
  value: "Amount (percent or naira)",
  minOrderNgn: "Smallest order",
  startsAt: "Starts",
  endsAt: "Ends",
  maxUses: "Total uses allowed",
  maxUsesPerUser: "Uses per person",

  // Money.
  currentPeriodEnd: "Paid until",
  priceNgn: "Price in naira",
  tier: "Plan",

  // What a job did.
  repaired: "Files repaired",
  unreadable: "Files unreadable",
  stillUnreadable: "Still unreadable",
  checked: "Files checked",
  purged: "Accounts purged",
  recipients: "Recipients",
  audience: "Audience",
  destination: "Where it points",
};

function fieldLabel(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key]!;
  // camelCase to words, so an unmapped column still reads as English.
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

/** Seconds, as the dropdown that set them says it. */
function reconnectLabel(v: unknown): string | null {
  if (typeof v !== "number") return null;
  if (v < 0) return "Wait for it, however long";
  if (v === 0) return "End the stream immediately";
  if (v % 3600 === 0) return `Wait ${v / 3600} hour${v === 3600 ? "" : "s"}`;
  return `Wait ${Math.round(v / 60)} minutes`;
}

function valueLabel(v: unknown, key?: string): string {
  if (key === "reconnectWindowSec") {
    const label = reconnectLabel(v);
    if (label) return label;
  }
  if (v === "[redacted]") return "hidden (secret)";
  if (key === "pillars" && Array.isArray(v)) {
    return pillarsLabel(pillarsOf({ pillars: v })) || "empty";
  }
  if (v === null || v === undefined) return "empty";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return v === "" ? "empty" : v;
  if (typeof v === "number") return String(v);
  return JSON.stringify(v);
}

export function AuditLogPage() {
  const [section, setSection] = React.useState("all");
  const [role, setRole] = React.useState("all");
  const [action, setAction] = React.useState("");
  const [expanded, setExpanded] = React.useState<string | null>(null);

  const query = useQuery({
    queryKey: ["admin", "audit", section, role, action],
    queryFn: async (): Promise<AuditEntry[]> => {
      const params = new URLSearchParams({ limit: "200" });
      if (section !== "all") params.set("capability", section);
      if (role !== "all") params.set("actorRole", role);
      if (action.trim()) params.set("action", action.trim());
      const res = await fetch(`/api/admin/audit-log?${params}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const columns: DataColumn<AuditEntry>[] = [
    {
      key: "createdAt",
      header: "When",
      width: "150px",
      sortable: true,
      accessor: (r) => r.createdAt,
      cell: (r) => (
        <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">
          {timeLabel(r.createdAt)}
        </span>
      ),
    },
    {
      key: "actor",
      header: "Who",
      cell: (r) => (
        <span className="block">
          <span className="block text-sm text-foreground">
            {r.actorName ?? r.actorEmail ?? "Deleted account"}
          </span>
          <span className="block text-xs text-muted-foreground">
            {r.actorRole ? roleLabel(r.actorRole) : "role not recorded"}
          </span>
        </span>
      ),
    },
    {
      key: "capability",
      header: "Section",
      width: "120px",
      cell: (r) =>
        r.capability ? (
          <StatusBadge>
            {SECTIONS.find((x) => x.value === r.capability)?.label ?? r.capability}
          </StatusBadge>
        ) : (
          <span className="text-xs text-muted-foreground">not recorded</span>
        ),
    },
    {
      key: "action",
      header: "Did what",
      cell: (r) => (
        <span className="block">
          <span className="block text-sm text-foreground">
            {actionLabel(r.action, r.targetType)}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {/* The name, with the id kept only when there is no name to show:
                a deleted record still has to be identifiable. */}
            {r.targetName ?? `${r.targetType} ${r.targetId}`}
          </span>
        </span>
      ),
    },
    {
      key: "changes",
      header: "Changed",
      width: "110px",
      cell: (r) => {
        const n = changedKeys(r).length;
        if (n === 0) {
          return <span className="text-xs text-muted-foreground">no fields</span>;
        }
        return (
          <span className="text-sm text-sky-400">
            {n} field{n === 1 ? "" : "s"}
          </span>
        );
      },
    },
  ];

  const rows = query.data ?? [];

  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Every action taken in the dashboard, the role it was taken under, and what changed."
      />
      <HowTo page="audit" />
      
      <div className="mb-4 flex flex-wrap gap-3">
        <Select value={section} onValueChange={setSection}>
          <SelectTrigger className="w-44 bg-card">
            <SelectValue placeholder="All sections" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All sections</SelectItem>
            {SECTIONS.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={role} onValueChange={setRole}>
          <SelectTrigger className="w-44 bg-card">
            <SelectValue placeholder="Any role" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any role</SelectItem>
            {ASSIGNABLE_ROLES.filter((r) => r.isStaff).map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder="Action, e.g. stream."
          className="w-56 bg-card"
        />
      </div>

      {query.isError ? (
        <div className="rounded-xl bg-card p-6">
          <p className="text-sm text-muted-foreground">
            The log could not be loaded.
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-3 text-sm text-sky-400 underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <DataTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.id}
            loading={query.isPending}
            onRowClick={(r) => setExpanded(expanded === r.id ? null : r.id)}
            emptyMessage={
              action || section !== "all" || role !== "all"
                ? "Nothing matches those filters."
                : "Nothing has been done yet."
            }
            initialSort={{ key: "createdAt", direction: "desc" }}
          />

          {expanded ? (
            <ChangeDetail entry={rows.find((r) => r.id === expanded) ?? null} />
          ) : null}
        </>
      )}
    </div>
  );
}

function ChangeDetail({ entry }: { entry: AuditEntry | null }) {
  if (!entry) return null;
  const keys = changedKeys(entry);

  return (
    <div className="mt-4 rounded-xl bg-card p-5">
      <h3 className="text-sm font-semibold text-foreground">
        {actionLabel(entry.action, entry.targetType)}:{" "}
        {entry.targetName ?? `${entry.targetType} ${entry.targetId}`}
      </h3>
      {entry.targetName ? (
        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground/70">
          {entry.targetType} {entry.targetId}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-muted-foreground">
        {timeLabel(entry.createdAt)}
        {entry.ip ? ` · from ${entry.ip}` : ""}
      </p>

      {keys.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No field-level record for this one. Actions logged before the log
          started keeping values, and actions that change nothing on a row, look
          like this.
        </p>
      ) : (
        <div className="mt-4 space-y-2">
          {keys.map((key) => (
            <div
              key={key}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg bg-background/60 px-3 py-2"
            >
              <span className="text-xs text-muted-foreground">
                {fieldLabel(key)}
              </span>
              <span className="text-sm text-foreground/70 line-through">
                {valueLabel(entry.before?.[key], key)}
              </span>
              <span className="text-sm text-sky-300">
                {valueLabel(entry.after?.[key], key)}
              </span>
            </div>
          ))}
        </div>
      )}

      {entry.meta && Object.keys(entry.meta).length > 0 ? (
        <pre className="mt-4 overflow-x-auto rounded-lg bg-background/60 p-3 text-xs text-muted-foreground">
          {JSON.stringify(entry.meta, null, 2)}
        </pre>
      ) : null}
    </div>
  );
}

export default AuditLogPage;
