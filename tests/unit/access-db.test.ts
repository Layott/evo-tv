/**
 * Pay per view end to end against the real local database (skipped without DATABASE_URL): price, buy, grant once,
 * play through the gate, lose it. Payments are the mock provider and a signed stand-in webhook; no request leaves
 * the machine. The edge's part (raw files of a sold stream) is Caddy's and is proven by running it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq, inArray, like } from "drizzle-orm";
import { NextRequest } from "next/server";

vi.mock("@/lib/email", () => ({ sendEmail: async () => {} }));
const me = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; role: string },
  session: null as null | string,
}));
vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => me.user,
  getSession: async () => (me.user && me.session ? { user: me.user, session: { id: me.session } } : null),
}));

const run = describe.skipIf(!process.env.DATABASE_URL);
const SECRET = "sk_test_ppv";
const stamp = `test_ppv_${Date.now()}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ppv-"));
const BASE = "http://edge.test/hls";

run("pay per view", () => {
  let db: typeof import("@/lib/db");
  let svc: typeof import("@/lib/access/service");
  let gate: typeof import("@/lib/access/gate");
  let checks: typeof import("@/lib/access/check");
  let renew: typeof import("@/app/api/playback/renew/route");
  let liveMaster: typeof import("@/app/api/hls/[id]/master.m3u8/route");
  let token: typeof import("@/lib/access/token");
  let play: typeof import("@/lib/api/playback");
  let adminRoute: typeof import("@/app/api/admin/paywall/route");
  let optionRoute: typeof import("@/app/api/admin/paywall/[optionId]/route");
  let buyRoute: typeof import("@/app/api/purchases/route");
  let verifyRoute: typeof import("@/app/api/payments/verify/[ref]/route");
  let hook: typeof import("@/app/api/payments/paystack/webhook/route");
  let edge: typeof import("@/app/api/edge/media-auth/route");
  let replayMaster: typeof import("@/app/api/replays/[id]/master.m3u8/route");
  let replayRung: typeof import("@/app/api/replays/[id]/[playlist]/route");
  let media: typeof import("@/app/api/media/[token]/[...path]/route");

  const stream = `${stamp}_live`;
  const freeStream = `${stamp}_free`;
  const vod = `${stamp}_vod`;
  const replayVod = `${stamp}_replayvod`;
  const rec = `rec_${crypto.createHash("sha256").update(stamp).digest("hex").slice(0, 20)}`;
  const iso = () => new Date().toISOString();

  type Person = { id: string; email: string; role: "user" | "premium" | "head_admin"; session: string };
  let n = 0;
  async function person(role: "user" | "premium" | "head_admin" = "user"): Promise<Person> {
    const id = `${stamp}_u${++n}`;
    await db.db.insert(db.schema.user).values({ id, name: "Buyer", email: `${id}@x.test`, role });
    return { id, email: `${id}@x.test`, role, session: await signIn(id) };
  }
  async function signIn(userId: string) {
    const id = `${stamp}_s${++n}`;
    await db.db.insert(db.schema.session).values({ id, userId, token: id, expiresAt: new Date(Date.now() + 86_400_000) });
    return id;
  }
  const as = (p: Person | null) => {
    me.user = p ? { id: p.id, email: p.email, role: p.role } : null;
    me.session = p?.session ?? null;
  };
  const json = (url: string, method: string, body?: unknown) =>
    new NextRequest(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });

  let admin: Person;
  async function addPrice(itemType: string, itemId: string, over: Record<string, unknown> = {}) {
    as(admin);
    const res = await adminRoute.POST(
      json("http://test/api/admin/paywall", "POST", { itemType, itemId, label: "Match pass", priceNgn: 1500, accessDays: null, ...over }),
    );
    expect(res.status).toBe(201);
    return (await res.json()).data as { id: string };
  }
  const members = async (itemType: string, itemId: string, includedFor: string) => {
    as(admin);
    expect((await adminRoute.PUT(json("http://test/api/admin/paywall", "PUT", { itemType, itemId, includedFor }))).status).toBe(200);
  };
  async function checkout(p: Person, optionId: string) {
    as(p);
    const res = await buyRoute.POST(json("http://test/api/purchases", "POST", { optionId, priceNgn: 1, amount: 1 }));
    return { res, body: await res.json() };
  }
  async function buy(p: Person, optionId: string) {
    const { body } = await checkout(p, optionId);
    const ref = body.data.reference as string;
    await verifyRoute.GET(new Request(`http://test/api/payments/verify/${ref}`), { params: Promise.resolve({ ref }) });
    return ref;
  }
  const webhook = (reference: string, kobo: number, userId: string) => {
    const body = JSON.stringify({ event: "charge.success", data: { reference, status: "success", amount: kobo, paid_at: iso(), metadata: { userId } } });
    return hook.POST(
      new Request("http://test/hook", {
        method: "POST",
        headers: { "x-paystack-signature": crypto.createHmac("sha512", SECRET).update(body).digest("hex") },
        body,
      }) as never,
    );
  };
  const rowOf = (ref: string) => svc.purchaseByReference(ref);
  const liveFor = async (p: Person | null, id = stream) => {
    as(p);
    const [row] = await db.db.select().from(db.schema.streams).where(eq(db.schema.streams.id, id));
    return play.stripPlayback({ id, hlsUrl: `${BASE}/${id}.m3u8`, isPremium: row!.isPremium }, await play.resolveViewer());
  };
  const vodFor = async (p: Person | null, id = vod) => {
    as(p);
    const [row] = await db.db.select().from(db.schema.vods).where(eq(db.schema.vods.id, id));
    return play.stripVodPlayback(
      { ...row!, isReplay: row!.recordingId !== null, hlsUrl: row!.hlsPath, mp4Url: row!.mp4Path },
      await play.resolveViewer(),
    );
  };
  /** What the edge is asked for a file under /hls/t/<token>/. */
  const atEdge = async (tok: string, file: string) => {
    checks.forgetGateChecks();
    const res = await edge.GET(new NextRequest("http://test/api/edge/media-auth", { headers: { "x-forwarded-uri": `/hls/t/${tok}/${file}` } }));
    return res.status;
  };
  const tokenIn = (url: string) => new URL(url).searchParams.get("t")!;

  beforeAll(async () => {
    Object.assign(process.env, {
      PAYMENT_PROVIDER: "mock",
      PAYSTACK_SECRET_KEY: SECRET,
      RTMP_HLS_BASE_URL: BASE,
      BETTER_AUTH_URL: "http://api.test",
    });
    db = await import("@/lib/db");
    svc = await import("@/lib/access/service");
    gate = await import("@/lib/access/gate");
    checks = await import("@/lib/access/check");
    renew = await import("@/app/api/playback/renew/route");
    liveMaster = await import("@/app/api/hls/[id]/master.m3u8/route");
    token = await import("@/lib/access/token");
    play = await import("@/lib/api/playback");
    adminRoute = await import("@/app/api/admin/paywall/route");
    optionRoute = await import("@/app/api/admin/paywall/[optionId]/route");
    buyRoute = await import("@/app/api/purchases/route");
    verifyRoute = await import("@/app/api/payments/verify/[ref]/route");
    hook = await import("@/app/api/payments/paystack/webhook/route");
    edge = await import("@/app/api/edge/media-auth/route");
    replayMaster = await import("@/app/api/replays/[id]/master.m3u8/route");
    replayRung = await import("@/app/api/replays/[id]/[playlist]/route");
    media = await import("@/app/api/media/[token]/[...path]/route");

    admin = await person("head_admin");
    for (const id of [stream, freeStream]) {
      await db.db.insert(db.schema.streams).values({
        id, title: "Final", streamerName: "EVO", streamKeyHash: id, ingestKind: "rtmp",
        hlsPath: `${BASE}/${id}.m3u8`, createdAt: iso(),
      });
    }
    await db.db.insert(db.schema.vods).values({
      id: vod, title: "Recap", durationSec: 600, publishedAt: iso(),
      hlsPath: "", mp4Path: `/api/uploads/videos/${stamp}.mp4`,
    });
  });

  afterAll(async () => {
    const d = db.db;
    const s = db.schema;
    await d.delete(s.priceOptions).where(like(s.priceOptions.itemId, "%test_ppv_%"));
    await d.delete(s.paidItems).where(like(s.paidItems.itemId, "%test_ppv_%"));
    await d.delete(s.streamRecordings).where(eq(s.streamRecordings.id, rec));
    await d.delete(s.vods).where(inArray(s.vods.id, [vod, replayVod]));
    await d.delete(s.streams).where(inArray(s.streams.id, [stream, freeStream]));
    await d.delete(s.auditLog).where(like(s.auditLog.actorId, `${stamp}%`));
    await d.delete(s.user).where(like(s.user.id, `${stamp}%`));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  let forever: { id: string };
  let month: { id: string };

  it("holds the screens limit at the token gate, and opens again the moment a screen is freed", async () => {
    const seats = await import("@/lib/playback/seats");
    const p = await person();
    const first = p.session;
    const second = await signIn(p.id);
    const other = { userId: p.id, sessionId: second };
    const master = async (tok?: string) => {
      as(p);
      const url = `http://test/api/hls/${freeStream}/master.m3u8${tok ? `?t=${tok}` : ""}`;
      return liveMaster.GET(new NextRequest(url), { params: Promise.resolve({ id: freeStream }) });
    };
    const tok = token.mintMediaToken({ kind: "stream", id: freeStream, userId: p.id, sessionId: first, hd: false });
    expect(await atEdge(tok, `${freeStream}_low-1.ts`)).toBe(200);

    expect(await seats.claimSeat(other, "other-device")).toEqual({ ok: true });
    checks.forgetGateChecks();
    const refused = await master();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "SCREEN_LIMIT", message: expect.stringContaining("1 screen") });
    // The address it already holds is refused too, and so is a new one.
    expect((await master(tok)).status).toBe(409);
    expect(await atEdge(tok, `${freeStream}_low-1.ts`)).toBe(403);
    const again = await renew.GET(new NextRequest(`http://test/api/playback/renew?t=${tok}`));
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe("SCREEN_LIMIT");

    await seats.releaseSeat(other, "other-device");
    // Without forgetting the gate's memory: a screens refusal is never remembered.
    const res = await edge.GET(
      new NextRequest("http://test/api/edge/media-auth", { headers: { "x-forwarded-uri": `/hls/t/${tok}/${freeStream}_low-1.ts` } }),
    );
    expect(res.status).toBe(200);
  });

  it("puts a stream on sale, audited with both sides", async () => {
    forever = await addPrice("stream", stream, { includesReplay: true });
    month = await addPrice("stream", stream, { label: "Month", priceNgn: 500, accessDays: 30, sortOrder: 1 });
    as(admin);
    await optionRoute.PATCH(json("http://test/x", "PATCH", { priceNgn: 2000 }), { params: Promise.resolve({ optionId: forever.id }) });
    const logs = await db.db.select().from(db.schema.auditLog).where(eq(db.schema.auditLog.targetId, forever.id));
    const edit = logs.find((l) => l.action === "paywall.option.update")!;
    expect(edit.before).toMatchObject({ priceNgn: 1500 });
    expect(edit.after).toMatchObject({ priceNgn: 2000 });
    expect(edit.capability).toBe("commerce");
  });

  it("refuses a price from anybody without commerce access", async () => {
    as(await person());
    const res = await adminRoute.POST(json("http://test/x", "POST", { itemType: "stream", itemId: stream, label: "x", priceNgn: 100, accessDays: 1 }));
    expect(res.status).toBe(403);
  });

  it("shows nothing to play before purchase, signed in or out", async () => {
    expect(await liveFor(await person())).toMatchObject({ hlsUrl: "", requiresPurchase: true });
    expect(await liveFor(null)).toMatchObject({ hlsUrl: "", requiresAuth: true, requiresPurchase: true });
    as(null);
    const offer = await (await buyRoute.GET(json(`http://test/api/purchases?itemType=stream&itemId=${stream}`, "GET"))).json();
    expect(offer.data.options.map((o: { priceNgn: number }) => o.priceNgn)).toEqual([2000, 500]);
    expect((await buyRoute.POST(json("http://test/api/purchases", "POST", { optionId: month.id }))).status).toBe(401);
  });

  it("takes the price from the option, grants once, and refuses the wrong amount", async () => {
    const p = await person();
    const { body } = await checkout(p, forever.id);
    const ref = body.data.reference as string;
    expect(body.data.priceNgn).toBe(2000);

    const wrong = await person();
    const short = (await checkout(wrong, forever.id)).body.data.reference as string;
    await webhook(short, 100_00, wrong.id);
    expect((await rowOf(short))!.status).toBe("rejected");
    await webhook(short, 2000_00, wrong.id);
    expect((await rowOf(short))!.status).toBe("rejected");
    expect(await liveFor(wrong)).toMatchObject({ requiresPurchase: true, hlsUrl: "" });

    expect((await rowOf(ref))!.status).toBe("pending");
    await webhook(ref, 2000_00, p.id);
    const first = (await rowOf(ref))!;
    await webhook(ref, 2000_00, p.id);
    await verifyRoute.GET(new Request("http://test/v"), { params: Promise.resolve({ ref }) });
    const again = (await rowOf(ref))!;
    expect(again).toMatchObject({ status: "paid", expiresAt: null, paidAt: first.paidAt });
    expect((await checkout(p, forever.id)).res.status).toBe(409);
  });

  it("gives 30 days, then takes them back", async () => {
    const p = await person();
    const ref = await buy(p, month.id);
    const row = (await rowOf(ref))!;
    expect(Date.parse(row.expiresAt!) - Date.parse(row.paidAt!)).toBe(30 * 86_400_000);
    const open = await liveFor(p);
    expect(open).toMatchObject({ paid: true, accessExpiresAt: row.expiresAt });
    await db.db.update(db.schema.itemPurchases).set({ expiresAt: new Date(Date.now() - 1000).toISOString() }).where(eq(db.schema.itemPurchases.reference, ref));
    expect(await liveFor(p)).toMatchObject({ requiresPurchase: true, hlsUrl: "" });
    // The address minted while it ran stops working too.
    expect(await atEdge(tokenIn(open.hlsUrl), `${stream}_mid.m3u8`)).toBe(403);
  });

  it("serves a sold stream's playlists and segments only for a good token on that stream", async () => {
    const p = await person("premium");
    await db.db.insert(db.schema.itemPurchases).values({
      id: `${stamp}_buy_hd`, userId: p.id, itemType: "stream", itemId: stream, optionId: forever.id, label: "x",
      priceNgn: 1, reference: `ppv-${stamp}-hd`, provider: "mock", status: "paid", createdAt: iso(), paidAt: iso(),
    });
    const url = (await liveFor(p)).hlsUrl;
    expect(url).toContain(`/api/hls/${stream}/master.m3u8?t=`);
    const t = tokenIn(url);
    expect(await atEdge(t, `${stream}_mid.m3u8`)).toBe(200);
    expect(await atEdge(t, `${stream}_mid-12.ts`)).toBe(200);
    expect(await atEdge(t, `${freeStream}_mid-12.ts`)).toBe(403);
    expect(await atEdge(`${t}x`, `${stream}_mid.m3u8`)).toBe(403);
    expect(await atEdge("nothing", `${stream}_mid.m3u8`)).toBe(403);

    // HD follows the plan the token was made under.
    const free = await person();
    await buy(free, month.id);
    const sd = tokenIn((await liveFor(free)).hlsUrl);
    expect(await atEdge(sd, `${stream}_mid-1.ts`)).toBe(200);
    expect(await atEdge(sd, `${stream}_hi-1.ts`)).toBe(403);
  });

  it("refuses a token once its session is gone, and one made for a session that may not watch", async () => {
    const p = await person();
    await buy(p, month.id);
    const t = tokenIn((await liveFor(p)).hlsUrl);
    expect(await atEdge(t, `${stream}_low.m3u8`)).toBe(200);
    // A second sign-in deletes the first session (one device).
    await db.db.delete(db.schema.session).where(eq(db.schema.session.id, p.session));
    await signIn(p.id);
    expect(await atEdge(t, `${stream}_low.m3u8`)).toBe(403);

    const other = await person();
    const forged = token.mintMediaToken({ kind: "stream", id: stream, userId: other.id, sessionId: other.session, hd: true });
    expect(await atEdge(forged, `${stream}_low.m3u8`)).toBe(403);
    // A buyer's id on somebody else's session is nobody.
    const swapped = token.mintMediaToken({ kind: "stream", id: stream, userId: p.id, sessionId: other.session, hd: false });
    expect(await atEdge(swapped, `${stream}_low.m3u8`)).toBe(403);
  });

  it("lets a copied address die 45 minutes after nobody plays it", async () => {
    const p = await person();
    const claims = { kind: "stream" as const, id: stream, userId: p.id, sessionId: p.session, hd: false };
    const start = Date.parse("2027-01-01T00:00:00.000Z");
    const t = token.mintMediaToken(claims, start);
    token.forgetMediaUse();
    expect(await token.readMediaToken(t, start + 46 * 60_000)).toBeNull();
    // In unbroken use it keeps playing.
    expect(await token.readMediaToken(t, start + 44 * 60_000)).not.toBeNull();
    expect(await token.readMediaToken(t, start + 45.5 * 60_000)).not.toBeNull();
  });

  it("includes Premium members only when the admin says so", async () => {
    const p = await person("premium");
    expect(await liveFor(p)).toMatchObject({ requiresPurchase: true });
    await members("stream", stream, "premium");
    const open = await liveFor(p);
    expect(open.requiresPurchase).toBeUndefined();
    const t = tokenIn(open.hlsUrl);
    expect(await atEdge(t, `${stream}_mid.m3u8`)).toBe(200);
    await members("stream", stream, "none");
    expect(await liveFor(p)).toMatchObject({ requiresPurchase: true });
    expect(await atEdge(t, `${stream}_mid.m3u8`)).toBe(403);
  });

  describe("sign in to watch anything", () => {
    const masterStatus = async (p: Person | null, query = "", id = freeStream) => {
      as(p);
      checks.forgetGateChecks();
      const res = await liveMaster.GET(new NextRequest(`http://api.test/api/hls/${id}/master.m3u8${query}`), {
        params: Promise.resolve({ id }),
      });
      return res.status;
    };

    it("gives a signed-out visitor no token and no master", async () => {
      const out = await liveFor(null, freeStream);
      expect(out).toMatchObject({ hlsUrl: "", requiresAuth: true });
      expect(await masterStatus(null)).toBe(401);
      expect(await masterStatus(null, "?t=made.up")).toBe(401);
      expect(await atEdge("made.up", `${freeStream}_low.m3u8`)).toBe(403);
    });

    it("gives a free viewer SD and a Premium viewer HD on a free stream", async () => {
      const free = await person();
      const out = await liveFor(free, freeStream);
      expect(out.hlsUrl).toContain(`/api/hls/${freeStream}/master.m3u8?t=`);
      const sd = tokenIn(out.hlsUrl);
      expect(await atEdge(sd, `${freeStream}_low.m3u8`)).toBe(200);
      expect(await atEdge(sd, `${freeStream}_mid-4.ts`)).toBe(200);
      expect(await atEdge(sd, `${freeStream}_hi.m3u8`)).toBe(403);
      expect(await atEdge(sd, `${freeStream}_fhd-4.ts`)).toBe(403);
      const hd = tokenIn((await liveFor(await person("premium"), freeStream)).hlsUrl);
      expect(await atEdge(hd, `${freeStream}_hi-4.ts`)).toBe(200);
      expect(await atEdge(hd, `${freeStream}_fhd.m3u8`)).toBe(200);
    });

    it("takes HD away when the plan ends, on the address already handed out", async () => {
      const p = await person("premium");
      const t = tokenIn((await liveFor(p, freeStream)).hlsUrl);
      await db.db.update(db.schema.user).set({ role: "user" }).where(eq(db.schema.user.id, p.id));
      expect(await atEdge(t, `${freeStream}_hi-1.ts`)).toBe(403);
      expect(await atEdge(t, `${freeStream}_mid-1.ts`)).toBe(200);
    });

    it("closes a premium stream to a free viewer", async () => {
      await db.db.update(db.schema.streams).set({ isPremium: true }).where(eq(db.schema.streams.id, freeStream));
      const free = await person();
      expect(await liveFor(free, freeStream)).toMatchObject({ hlsUrl: "" });
      expect(await masterStatus(free)).toBe(403);
      await db.db.update(db.schema.streams).set({ isPremium: false }).where(eq(db.schema.streams.id, freeStream));
    });

    it("refuses expired and revoked tokens, and another session's renewal", async () => {
      const p = await person();
      const claims = { kind: "stream" as const, id: freeStream, userId: p.id, sessionId: p.session, hd: false };
      const old = token.mintMediaToken(claims, Date.now() - 60 * 60_000);
      token.forgetMediaUse();
      expect(await atEdge(old, `${freeStream}_low.m3u8`)).toBe(403);

      const ask = async (who: Person | null, t: string) => {
        as(who);
        return renew.GET(new NextRequest(`http://api.test/api/playback/renew?t=${t}`));
      };
      const fresh = await ask(p, old);
      expect(fresh.status).toBe(200);
      expect(await atEdge((await fresh.json()).data.token, `${freeStream}_low.m3u8`)).toBe(200);
      expect((await ask(null, old)).status).toBe(401);
      expect((await ask(await person(), old)).status).toBe(404);
      expect((await ask(p, `${old}x`)).status).toBe(404);

      const live = token.mintMediaToken(claims);
      await db.db.delete(db.schema.session).where(eq(db.schema.session.id, p.session));
      expect(await atEdge(live, `${freeStream}_low.m3u8`)).toBe(403);
    });

    it("says whose token it is, and on which device", async () => {
      const p = await person();
      await db.db.update(db.schema.session).set({ userAgent: "Phone", ipAddress: "10.0.0.9" }).where(eq(db.schema.session.id, p.session));
      const t = tokenIn((await liveFor(p, freeStream)).hlsUrl);
      expect(await checks.describeMediaToken(t)).toMatchObject({
        userId: p.id,
        sessionId: p.session,
        kind: "stream",
        id: freeStream,
        device: { userAgent: "Phone", ipAddress: "10.0.0.9" },
      });
      expect(await checks.describeMediaToken(`${t}x`)).toBeNull();
    });
  });

  it("never hands out a paid video's file address", async () => {
    const option = await addPrice("vod", vod, { accessDays: 7 });
    const p = await person();
    const locked = await vodFor(p);
    expect(locked).toMatchObject({ hlsUrl: "", mp4Url: "", requiresPurchase: true });
    await buy(p, option.id);
    const open = await vodFor(p);
    expect(open.mp4Url).toBe("");
    expect(open.hlsUrl).toMatch(/^http:\/\/api\.test\/api\/media\/[^/]+\/video\.mp4$/);
    expect(JSON.stringify([locked.hlsUrl, open.hlsUrl])).not.toContain("uploads");
    expect(await gate.isVideoFile(`videos/${stamp}.mp4`)).toBe(true);
  });

  it("refuses to sell a file it cannot close", async () => {
    await db.db.insert(db.schema.vods).values({ id: replayVod, title: "Outside", durationSec: 10, publishedAt: iso(), mp4Path: "https://elsewhere.example/a.mp4" });
    as(admin);
    const res = await adminRoute.POST(json("http://test/x", "POST", { itemType: "vod", itemId: replayVod, label: "x", priceNgn: 100, accessDays: null }));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("NOT_GATEABLE");
    await db.db.delete(db.schema.vods).where(eq(db.schema.vods.id, replayVod));
  });

  it("closes the replay of a sold stream and plays it through our own addresses", async () => {
    await db.db.insert(db.schema.streamRecordings).values({
      id: rec, streamId: stream, sessionStartedAt: iso(), status: "ready", storagePrefix: `recordings/${rec}`, vodId: replayVod, privateSegments: true,
    });
    await db.db.insert(db.schema.streamRecordingSegments).values({
      recordingId: rec, rung: "_low", seq: 0, sourceName: "a-1.ts", sourceNumber: 1, durationMs: 2000, bytes: 10, storageKey: `recordings/${rec}/_low/0.ts`,
    });
    await db.db.insert(db.schema.vods).values({
      id: replayVod, streamId: stream, recordingId: rec, title: "Replay", durationSec: 3600, publishedAt: iso(),
      hlsPath: `/api/replays/${rec}/master.m3u8`,
    });
    const master = async (p: Person | null, query = "") => {
      as(p);
      checks.forgetGateChecks();
      return replayMaster.GET(new NextRequest(`http://api.test/api/replays/${rec}/master.m3u8${query}`), { params: Promise.resolve({ id: rec }) });
    };
    const outsider = await person("premium");
    expect((await master(null)).status).toBe(401);
    expect((await master(outsider)).status).toBe(403);
    expect(await vodFor(outsider, replayVod)).toMatchObject({ hlsUrl: "", requiresPurchase: true });

    // Month pass without the replay opens the live stream, not the replay.
    const month_ = await person();
    await buy(month_, month.id);
    expect((await master(month_)).status).toBe(403);

    const buyer = await person();
    await buy(buyer, forever.id);
    const url = (await vodFor(buyer, replayVod)).hlsUrl;
    const t = tokenIn(url);
    const body = await (await master(null, `?t=${t}`)).text();
    expect(body).toContain(`_low.m3u8?t=${t}`);
    as(null);
    const rung = await (
      await replayRung.GET(new NextRequest(`http://api.test/api/replays/${rec}/_low.m3u8?t=${t}`), { params: Promise.resolve({ id: rec, playlist: "_low.m3u8" }) })
    ).text();
    expect(rung).toContain(`http://api.test/api/media/${t}/s/recordings/${rec}/_low/0.ts`);
    expect(rung).not.toContain("/api/uploads/");

    const file = async (tok: string, parts: string[]) => {
      checks.forgetGateChecks();
      return (await media.GET(new NextRequest("http://test/x"), { params: Promise.resolve({ token: tok, path: parts }) })).status;
    };
    // Allowed (404 here only because no object was stored), then another folder, then no token.
    expect(await file(t, ["s", "recordings", rec, "_low", "0.ts"])).toBe(404);
    expect(await file(t, ["s", "videos", `${stamp}.mp4`])).toBe(403);
    // The buyer is on a free plan: the 720p folder is not theirs, whatever the name typed.
    expect(await file(t, ["s", "recordings", rec, "_hi", "0.ts"])).toBe(403);
    expect(await file("nothing", ["s", "recordings", rec, "_low", "0.ts"])).toBe(403);
  });

  it("goes back to the ordinary rules when the last price is removed, still signed in only", async () => {
    for (const option of [forever, month]) {
      as(admin);
      await optionRoute.DELETE(json("http://test/x", "DELETE"), { params: Promise.resolve({ optionId: option.id }) });
    }
    const viewer = await person();
    expect((await liveFor(viewer)).hlsUrl).toContain(`/api/hls/${stream}/master.m3u8?t=`);
    // Its replay is free again, and plays from the address alone, as the app's player asks for it.
    const url = (await vodFor(viewer, replayVod)).hlsUrl;
    as(null);
    checks.forgetGateChecks();
    const res = await replayMaster.GET(new NextRequest(url), { params: Promise.resolve({ id: rec }) });
    expect(res.status).toBe(200);
    const bare = await replayMaster.GET(new NextRequest(url.split("?")[0]!), { params: Promise.resolve({ id: rec }) });
    expect(bare.status).toBe(401);
  });
});
