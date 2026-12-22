import { isNonPlayerClient, isSharedMobileNetwork, networkKind } from "./networks";

/**
 * How much a source looks like it is feeding a restream, from what the server saw. Pure: every weight and limit is
 * here and nowhere else.
 */

/** A source at or above this is listed. */
export const FLAG_SCORE = 50;
/** A source at or above this also alerts the admins. */
export const ALERT_SOURCE_SCORE = 70;

/** A gap longer than this ends a continuous run. */
export const RUN_GAP_MS = 6 * 60_000;
/** Activity older than this is not part of what is happening now. */
export const CURRENT_MS = 10 * 60_000;
/** About five minutes of two second segments. */
export const SEGMENTS_WITHOUT_PLAYER = 150;
export const NETWORKS_AT_ONCE = 3;
/** Networks count as used at once only when they overlap this long, so moving between them is not sharing. */
export const OVERLAP_MS = 3 * 60_000;

export interface ActivityRow {
  userId: string | null;
  ipHash: string;
  userAgent: string;
  asn: number | null;
  asOrg: string | null;
  runStartedAt: string;
  lastSeenAt: string;
  playerBeats: number;
  masterRequests: number;
  segmentRequests: number;
}

export interface Scored {
  /** `user:<id>` or `ip:<hash>`. */
  subject: string;
  userId: string | null;
  score: number;
  reasons: string[];
  networks: string[];
  userAgents: string[];
  minutes: number;
}

const minutesOf = (row: ActivityRow) =>
  Math.max(0, Math.round((Date.parse(row.lastSeenAt) - Date.parse(row.runStartedAt)) / 60_000));

/** The most networks that were all in use together. A network the database cannot name is not counted. */
function networksAtOnce(rows: readonly ActivityRow[]): number {
  const spans = new Map<number, { from: number; to: number }>();
  for (const r of rows) {
    if (r.asn === null) continue;
    const from = Date.parse(r.runStartedAt);
    const to = Date.parse(r.lastSeenAt);
    const span = spans.get(r.asn);
    spans.set(r.asn, { from: Math.min(from, span?.from ?? from), to: Math.max(to, span?.to ?? to) });
  }
  const all = [...spans.values()];
  return Math.max(0, ...all.map((s) => all.filter((o) => o.from <= s.from && o.to >= s.from + OVERLAP_MS).length));
}

export const networkLabel = (row: Pick<ActivityRow, "asn" | "asOrg">) =>
  row.asn === null ? "Unknown network" : `${row.asOrg || "Network"} (AS${row.asn})`;

/**
 * Score every source active now. Requests nobody is signed in for (segments, the app's player asking for a master
 * playlist) count towards the account seen on the same address, when there is exactly one. Never on a mobile
 * carrier, where the address is shared with strangers.
 */
export function scoreActivity(rows: readonly ActivityRow[], now: number): Scored[] {
  const current = rows.filter((r) => Date.parse(r.lastSeenAt) >= now - CURRENT_MS);

  const accountsByIp = new Map<string, Set<string>>();
  const beatsByIp = new Map<string, number>();
  for (const r of current) {
    beatsByIp.set(r.ipHash, (beatsByIp.get(r.ipHash) ?? 0) + r.playerBeats);
    if (r.userId) accountsByIp.set(r.ipHash, (accountsByIp.get(r.ipHash) ?? new Set()).add(r.userId));
  }

  const subjects = new Map<string, { userId: string | null; rows: ActivityRow[] }>();
  for (const r of current) {
    const onIp = accountsByIp.get(r.ipHash);
    const shared = isSharedMobileNetwork({ asn: r.asn, org: r.asOrg });
    const userId = r.userId ?? (onIp?.size === 1 && !shared ? [...onIp][0]! : null);
    const subject = userId ? `user:${userId}` : `ip:${r.ipHash}`;
    const entry = subjects.get(subject) ?? { userId, rows: [] };
    entry.rows.push(r);
    subjects.set(subject, entry);
  }

  return [...subjects].map(([subject, { userId, rows: mine }]) => {
    let score = 0;
    const reasons: string[] = [];
    const add = (points: number, reason: string) => {
      score += points;
      reasons.push(reason);
    };

    const kinds = mine.map((r) => networkKind({ asn: r.asn, org: r.asOrg }));
    const minutes = Math.max(...mine.map(minutesOf));

    if (mine.some((r) => r.segmentRequests + r.masterRequests > 0 && isNonPlayerClient(r.userAgent))) {
      add(50, "A video tool, not a player, is fetching the stream");
    }
    if ([...new Set(mine.map((r) => r.ipHash))].some((ip) => {
      const segments = current.filter((r) => r.ipHash === ip).reduce((n, r) => n + r.segmentRequests, 0);
      return segments >= SEGMENTS_WITHOUT_PLAYER && (beatsByIp.get(ip) ?? 0) === 0;
    })) {
      add(30, "Video is being fetched with no player saying it is playing");
    }
    if (kinds.includes("hosting")) add(35, "Watching from a rented server network");
    else if (kinds.includes("vpn")) add(15, "Watching through a VPN");
    if (minutes >= 6 * 60) add(40, "Playing without a break for more than 6 hours");
    else if (minutes >= 3 * 60) add(20, "Playing without a break for more than 3 hours");

    const networks = networksAtOnce(mine);
    if (userId && networks >= NETWORKS_AT_ONCE) add(50, `One account is playing from ${networks} networks at once`);

    return {
      subject,
      userId,
      score,
      reasons,
      networks: [...new Set(mine.map(networkLabel))],
      userAgents: [...new Set(mine.map((r) => r.userAgent || "No client name"))].slice(0, 5),
      minutes,
    };
  });
}
