/**
 * The fields an audit row stores, decided once.
 *
 * A log that stores the whole row twice is unreadable and leaks columns nobody
 * asked about; one that stores only the new value cannot answer "what was it
 * before". So:
 *
 *   create  (no before)  the whole created row, as `after`
 *   delete  (no after)   the whole deleted row, as `before`
 *   update               only the keys that moved, on both sides
 *   nothing to record    null
 *
 * Kept free of the database so the rule can be tested and called from anywhere.
 */
export type AuditSides = {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

const SECRET_KEY = /password|passwd|secret|token|hash|salt|apikey|streamkey|privatekey|credential|cookie|authorization|signature|^t?otp/;

/**
 * Replace the value of any secret-looking key, at any depth, with a marker.
 * The key stays so the log still says a secret changed; the value never lands
 * in the table. Creates and deletes store whole rows, so this is what keeps a
 * key hash, a session token or a password hash out of the log.
 */
export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v)) as unknown as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] =
        SECRET_KEY.test(k.toLowerCase().replace(/[^a-z0-9]/g, "")) && v != null
          ? "[redacted]"
          : redactSecrets(v);
    }
    return out as T;
  }
  return value;
}

function redacted(s: AuditSides | null): AuditSides | null {
  return s ? { before: redactSecrets(s.before), after: redactSecrets(s.after) } : s;
}

export function diffFields(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): AuditSides | null {
  return redacted(rawDiff(before, after));
}

function rawDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): AuditSides | null {
  if (!before && !after) return null;
  if (!before && after) {
    return Object.keys(after).length > 0 ? { before: null, after: { ...after } } : null;
  }
  if (before && !after) {
    return Object.keys(before).length > 0 ? { before: { ...before }, after: null } : null;
  }
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after as Record<string, unknown>)) {
    const was = (before as Record<string, unknown>)[key];
    const now = (after as Record<string, unknown>)[key];
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    b[key] = was ?? null;
    a[key] = now ?? null;
  }
  return Object.keys(a).length > 0 ? { before: b, after: a } : null;
}

/** Where a request came from: first `x-forwarded-for` hop (Caddy puts the client first), else `x-real-ip`. */
export function requestOrigin(h: { get(name: string): string | null }): {
  ip: string | null;
  userAgent: string | null;
} {
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    ip: forwarded || h.get("x-real-ip") || null,
    userAgent: h.get("user-agent"),
  };
}
