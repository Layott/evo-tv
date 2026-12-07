import { describe, expect, it, vi } from "vitest";

import { diffFields, redactSecrets, requestOrigin } from "@/lib/api/audit-diff";

describe("diffFields", () => {
  it("a create stores the whole created row as after, nothing as before", () => {
    expect(diffFields(null, { id: "a1", placement: "sidebar", active: true })).toEqual({
      before: null,
      after: { id: "a1", placement: "sidebar", active: true },
    });
    expect(diffFields(undefined, { id: "a1" })).toEqual({ before: null, after: { id: "a1" } });
  });

  it("a delete stores the whole deleted row as before, nothing as after", () => {
    expect(diffFields({ id: "a1", name: "Banner" }, null)).toEqual({
      before: { id: "a1", name: "Banner" },
      after: null,
    });
  });

  it("an update stores only the keys that moved, on both sides", () => {
    expect(
      diffFields({ id: "a1", name: "Old", active: true }, { id: "a1", name: "New", active: true }),
    ).toEqual({ before: { name: "Old" }, after: { name: "New" } });
  });

  it("an update records a key that was missing as null before", () => {
    expect(diffFields({ id: "a1" }, { id: "a1", note: "x" })).toEqual({
      before: { note: null },
      after: { note: "x" },
    });
  });

  it("returns null when nothing changed or nothing was passed", () => {
    expect(diffFields({ a: 1 }, { a: 1 })).toBeNull();
    expect(diffFields(null, null)).toBeNull();
    expect(diffFields(undefined, undefined)).toBeNull();
    expect(diffFields(null, {})).toBeNull();
  });
});

describe("requestOrigin", () => {
  const headers = (map: Record<string, string>) => ({ get: (k: string) => map[k] ?? null });

  it("takes the first x-forwarded-for hop and the user agent", () => {
    expect(
      requestOrigin(headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1", "user-agent": "UA/1" })),
    ).toEqual({ ip: "1.2.3.4", userAgent: "UA/1" });
  });

  it("falls back to x-real-ip", () => {
    expect(requestOrigin(headers({ "x-real-ip": "9.9.9.9" }))).toEqual({
      ip: "9.9.9.9",
      userAgent: null,
    });
  });

  it("is empty when no headers are present", () => {
    expect(requestOrigin(headers({}))).toEqual({ ip: null, userAgent: null });
  });
});

describe("writeAudit", () => {
  async function load(headerMap: Record<string, string> | "throw") {
    vi.resetModules();
    const values = vi.fn().mockResolvedValue(undefined);
    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/db", () => ({
      db: { insert: () => ({ values }) },
      schema: { auditLog: {}, user: {} },
    }));
    vi.doMock("next/headers", () => ({
      headers: async () => {
        if (headerMap === "throw") throw new Error("outside a request");
        return { get: (k: string) => headerMap[k] ?? null };
      },
    }));
    const mod = await import("@/lib/api/audit-write");
    return { writeAudit: mod.writeAudit, values };
  }

  const base = {
    actorId: "u1",
    actorRole: "head_admin",
    capability: "commerce",
    action: "ad.create",
    targetType: "ad",
    targetId: "ad_1",
  };

  it("records ip, user agent and the full created row inside a request", async () => {
    const { writeAudit, values } = await load({
      "x-forwarded-for": "5.6.7.8, 10.0.0.1",
      "user-agent": "Phone/2",
    });
    await writeAudit({ ...base, before: null, after: { id: "ad_1", placement: "sidebar" } });
    const row = values.mock.calls[0][0];
    expect(row.ip).toBe("5.6.7.8");
    expect(row.userAgent).toBe("Phone/2");
    expect(row.before).toBeNull();
    expect(row.after).toEqual({ id: "ad_1", placement: "sidebar" });
  });

  it("still writes outside a request, with no ip", async () => {
    const { writeAudit, values } = await load("throw");
    await writeAudit({ ...base, action: "ad.delete", before: { id: "ad_1" }, after: null });
    const row = values.mock.calls[0][0];
    expect(row.ip).toBeNull();
    expect(row.userAgent).toBeNull();
    expect(row.before).toEqual({ id: "ad_1" });
  });

  it("there is exactly one implementation of writeAudit", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(import.meta.dirname, "../..");
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(e.name) && /function writeAudit\b/.test(fs.readFileSync(full, "utf8"))) {
          found.push(path.relative(root, full).split(path.sep).join("/"));
        }
      }
    };
    for (const d of ["app", "lib", "components"]) walk(path.join(root, d));
    expect(found).toEqual(["lib/api/audit-write.ts"]);
  });
});

describe("secrets never reach the audit table", () => {
  const row = {
    id: "k1",
    name: "Main",
    keyHash: "abc123",
    streamKeyHash: "def456",
    password: "hunter2",
    verifyToken: "tok",
    accessToken: "at",
    nested: { clientSecret: "s", label: "ok" },
  };
  const hidden = ["abc123", "def456", "hunter2", "tok", "at"];

  it("a create hides every secret-looking key and keeps the rest", () => {
    const out = diffFields(null, row)!;
    const text = JSON.stringify(out);
    for (const v of hidden) expect(text).not.toContain(v);
    expect(out.after).toMatchObject({ id: "k1", name: "Main", keyHash: "[redacted]", nested: { clientSecret: "[redacted]", label: "ok" } });
  });

  it("a delete hides them on the before side", () => {
    const text = JSON.stringify(diffFields(row, null));
    for (const v of hidden) expect(text).not.toContain(v);
    expect(text).toContain("[redacted]");
  });

  it("an update that moves a secret says it moved without saying to what", () => {
    const out = diffFields({ id: "k1", keyHash: "old" }, { id: "k1", keyHash: "new" })!;
    expect(out).toEqual({ before: { keyHash: "[redacted]" }, after: { keyHash: "[redacted]" } });
  });

  it("leaves a null secret alone and ordinary keys untouched", () => {
    expect(redactSecrets({ password: null, key: "feature.x", name: "n" })).toEqual({
      password: null,
      key: "feature.x",
      name: "n",
    });
  });
});

describe("writeAudit failure and actor role", () => {
  async function load(opts: { insertFails?: boolean; role?: string | null }) {
    vi.resetModules();
    const values = opts.insertFails
      ? vi.fn().mockRejectedValue(new Error("db down"))
      : vi.fn().mockResolvedValue(undefined);
    const error = vi.fn();
    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/db", () => ({
      db: { insert: () => ({ values }) },
      schema: { auditLog: {}, user: {} },
    }));
    vi.doMock("@/lib/api/current-role", () => ({ currentRole: async () => opts.role ?? null }));
    vi.doMock("@/lib/log", () => ({ log: { error } }));
    vi.doMock("next/headers", () => ({ headers: async () => ({ get: () => null }) }));
    const mod = await import("@/lib/api/audit-write");
    return { writeAudit: mod.writeAudit, values, error };
  }
  const base = { actorId: "u1", action: "ad.update", targetType: "ad", targetId: "ad_1" };

  it("does not throw when the insert fails, but logs action and target, never the payload", async () => {
    const { writeAudit, error } = await load({ insertFails: true });
    await expect(
      writeAudit({ ...base, before: { a: 1, keyHash: "SECRETVALUE" }, after: { a: 2, keyHash: "SECRETVALUE2" } }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    const [evt, fields] = error.mock.calls[0];
    expect(evt).toBe("audit.write_failed");
    expect(fields).toMatchObject({ action: "ad.update", targetType: "ad", targetId: "ad_1", error: "db down" });
    expect(JSON.stringify(fields)).not.toContain("SECRET");
    expect(fields).not.toHaveProperty("before");
    expect(fields).not.toHaveProperty("after");
  });

  it("a deleted actor account records a null role, like currentRole says", async () => {
    const { writeAudit, values } = await load({ role: null });
    await writeAudit({ ...base, before: { a: 1 }, after: { a: 2 } });
    expect(values.mock.calls[0][0].actorRole).toBeNull();
  });

  it("a live actor gets the current role, and the system gets 'system'", async () => {
    const live = await load({ role: "admin" });
    await live.writeAudit({ ...base, before: { a: 1 }, after: { a: 2 } });
    expect(live.values.mock.calls[0][0].actorRole).toBe("admin");
    const sys = await load({});
    await sys.writeAudit({ ...base, actorId: null, before: { a: 1 }, after: { a: 2 } });
    expect(sys.values.mock.calls[0][0].actorRole).toBe("system");
  });

  it("redacts secrets in meta", async () => {
    const { writeAudit, values } = await load({ role: "admin" });
    await writeAudit({ ...base, meta: { token: "T0K", note: "n" } });
    expect(values.mock.calls[0][0].meta).toEqual({ token: "[redacted]", note: "n" });
  });
});
