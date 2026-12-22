import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The watch party model and its routes against a real Postgres. Runs only when PARTIES_TEST_DATABASE_URL points at a
 * migrated database; every row it makes carries the `wpt_` prefix and is removed afterwards.
 */
const URL_ = process.env.PARTIES_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

const who = vi.hoisted(() => ({ id: null as string | null }));
vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => (who.id ? { id: who.id, role: "user" } : null),
  getSession: async () => (who.id ? { user: { id: who.id, role: "user" }, session: { id: `${who.id}_s` } } : null),
}));

const STAMP = Date.now().toString(36);
const u = (n: string) => `wpt_${n}_${STAMP}`;
const HOST = u("plus");
const PREMIUM = u("premium");
const GUEST = u("guest");
const OTHER = u("other");
const VOD = u("vod");
const PAID_VOD = u("paidvod");
const HLS = "https://cdn.example/x/master.m3u8";
const OWN_VOD = u("ownvod");

run("watch parties (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let bus: typeof import("@/lib/sse/bus");
  let parties: typeof import("@/app/api/parties/route");
  let one: typeof import("@/app/api/parties/[token]/route");
  let join: typeof import("@/app/api/parties/[token]/join/route");
  let leave: typeof import("@/app/api/parties/[token]/leave/route");
  let sync: typeof import("@/app/api/parties/[token]/sync/route");
  let chat: typeof import("@/app/api/parties/[token]/messages/route");
  let member: typeof import("@/app/api/parties/[token]/members/[userId]/route");
  let sse: typeof import("@/app/api/sse/party/[token]/route");
  let token = "";
  let partyId = "";

  const req = (method: string, body?: unknown) =>
    new NextRequest("http://localhost/api/parties", {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const ctx = (extra: Record<string, string> = {}) => ({ params: Promise.resolve({ token, ...extra }) }) as never;
  const read = async (res: Response) => ({ status: res.status, json: await res.json() });
  const as = (id: string | null) => {
    who.id = id;
  };
  const create = async (id: string | null, targetId = VOD) => {
    as(id);
    return read(await parties.POST(req("POST", { targetType: "vod", targetId })));
  };
  const call = async (handler: (r: NextRequest, c: never) => Promise<Response>, id: string | null, body?: unknown, extra = {}) => {
    as(id);
    return read(await handler(req(body === undefined ? "GET" : "POST", body), ctx(extra)));
  };

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    bus = await import("@/lib/sse/bus");
    parties = await import("@/app/api/parties/route");
    one = await import("@/app/api/parties/[token]/route");
    join = await import("@/app/api/parties/[token]/join/route");
    leave = await import("@/app/api/parties/[token]/leave/route");
    sync = await import("@/app/api/parties/[token]/sync/route");
    chat = await import("@/app/api/parties/[token]/messages/route");
    member = await import("@/app/api/parties/[token]/members/[userId]/route");
    sse = await import("@/app/api/sse/party/[token]/route");

    for (const id of [HOST, PREMIUM, GUEST, OTHER]) {
      await db.insert(schema.user).values({ id, name: id, email: `${id}@example.test`, emailVerified: true });
    }
    const end = new Date(Date.now() + 86_400_000).toISOString();
    for (const [id, tier] of [[HOST, "plus"], [PREMIUM, "premium"]] as const) {
      await db.insert(schema.subscriptions).values({
        id: u(`sub_${tier}`),
        userId: id,
        tier,
        status: "active",
        provider: "mock",
        createdAt: new Date().toISOString(),
        currentPeriodEnd: end,
      } as never);
    }
    for (const [id, isPremium] of [[VOD, false], [PAID_VOD, true]] as const) {
      await db.insert(schema.vods).values({
        id,
        title: isPremium ? "Paid video" : "Free video",
        description: "",
        thumbnailUrl: "",
        hlsPath: HLS,
        mp4Path: "",
        durationSec: 600,
        publishedAt: new Date().toISOString(),
        isPremium,
      } as never);
    }
  });

  afterAll(async () => {
    const { inArray, like } = await import("drizzle-orm");
    await db.delete(schema.user).where(like(schema.user.id, `wpt_%_${STAMP}`));
    await db.delete(schema.vods).where(inArray(schema.vods.id, [VOD, PAID_VOD, OWN_VOD]));
    await bus.closeBus();
  });

  it("only Premium Plus may host", async () => {
    for (const id of [GUEST, PREMIUM]) {
      const res = await create(id);
      expect(res.status).toBe(403);
      expect(res.json.code).toBe("PLAN_REQUIRED");
    }
    expect((await create(null)).status).toBe(401);
    const res = await create(HOST);
    expect(res.status).toBe(201);
    token = res.json.data.token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const { eq } = await import("drizzle-orm");
    partyId = (await db.select().from(schema.parties).where(eq(schema.parties.token, token)))[0]!.id;
  });

  it("shows a signed-out visitor what it is, with nothing to play", async () => {
    const res = await call(one.GET as never, null);
    expect(res.status).toBe(200);
    expect(res.json.data.media).toMatchObject({ title: "Free video", src: null, locked: "sign_in" });
    expect(res.json.data.members).toEqual([]);
    expect(JSON.stringify(res.json)).not.toContain(HLS);
  });

  it("lets any signed-in account join by the link and play on its own plan", async () => {
    const before = await call(one.GET as never, GUEST);
    expect(before.json.data.media.src).toBeNull();
    const res = await call(join.POST as never, GUEST, {});
    expect(res.status).toBe(200);
    expect(res.json.data.viewer.isMember).toBe(true);
    expect(res.json.data.media.src).toBe(HLS);
    expect(res.json.data.memberCount).toBe(2);
  });

  it("plays our own file through the token gate, on the guest's own sign-in", async () => {
    await db.insert(schema.vods).values({
      id: OWN_VOD, title: "Our upload", description: "", thumbnailUrl: "", hlsPath: "",
      mp4Path: `/api/uploads/videos/${OWN_VOD}.mp4`, durationSec: 600, publishedAt: new Date().toISOString(),
    } as never);
    const party = (await create(HOST, OWN_VOD)).json.data.token as string;
    as(GUEST);
    const res = await read(await join.POST(req("POST", {}), { params: Promise.resolve({ token: party }) }));
    const src = res.json.data.media.src as string;
    expect(src).toMatch(/\/api\/media\/[^/]+\/video\.mp4$/);
    expect(JSON.stringify(res.json)).not.toContain("/api/uploads/");
    const { decodeMediaToken } = await import("@/lib/access/token");
    expect(decodeMediaToken(src.split("/").at(-2))).toMatchObject({ kind: "vod", id: OWN_VOD, userId: GUEST, sessionId: `${GUEST}_s` });
  });

  it("answers 404 for a link that is not a party", async () => {
    as(GUEST);
    const res = await join.POST(req("POST", {}), { params: Promise.resolve({ token: "a".repeat(24) }) });
    expect((await res.json()).code).toBe("PARTY_NOT_FOUND");
    expect(res.status).toBe(404);
  });

  it("does not open premium content to a guest without a plan", async () => {
    const made = await create(HOST, PAID_VOD);
    const paid = made.json.data.token as string;
    as(GUEST);
    const res = await read(await join.POST(req("POST", {}), { params: Promise.resolve({ token: paid }) }));
    expect(res.json.data.media).toMatchObject({ src: null, locked: "premium" });
  });

  it("sends the host's play, pause and seek to guests in order", async () => {
    as(GUEST);
    const stream = await sse.GET(req("GET"), ctx());
    expect(stream.status).toBe(200);
    const reader = stream.body!.getReader();
    const frames: Array<Record<string, unknown>> = [];
    const until = async (n: number) => {
      while (frames.filter((f) => f.type === "sync").length < n) {
        const { value } = await reader.read();
        for (const line of new TextDecoder().decode(value).split("\n")) {
          if (line.startsWith("data: ")) frames.push(JSON.parse(line.slice(6)));
        }
      }
    };
    await until(0);
    for (const [playing, positionSec] of [[true, 0], [false, 12], [false, 300]] as const) {
      expect((await call(sync.POST as never, HOST, { playing, positionSec })).status).toBe(200);
    }
    await until(3);
    const got = frames.filter((f) => f.type === "sync");
    expect(got.map((f) => [f.playing, f.positionSec])).toEqual([[true, 0], [false, 12], [false, 300]]);
    expect(got.map((f) => f.seq)).toEqual([1, 2, 3]);
    await reader.cancel();
    // Somebody arriving now starts where the host is.
    const room = await call(one.GET as never, GUEST);
    expect(room.json.data.sync).toEqual({ playing: false, positionSec: 300, seq: 3 });
  });

  it("refuses a guest as host and a stranger as listener", async () => {
    const res = await call(sync.POST as never, GUEST, { playing: true, positionSec: 1 });
    expect(res.json.code).toBe("HOST_ONLY");
    as(OTHER);
    const stream = await sse.GET(req("GET"), ctx());
    expect(stream.status).toBe(403);
    expect((await call(chat.GET as never, OTHER)).status).toBe(403);
  });

  it("carries chat, refuses links and limits the rate", async () => {
    const sent = await call(chat.POST as never, GUEST, { body: "hello" });
    expect(sent.status).toBe(201);
    expect(sent.json.data.body).toBe("hello");
    expect((await call(chat.GET as never, HOST)).json.data.map((m: { body: string }) => m.body)).toEqual(["hello"]);
    expect((await call(chat.POST as never, GUEST, { body: "join scam.xyz now" })).json.code).toBe("MESSAGE_REFUSED");
    expect((await call(chat.POST as never, GUEST, { body: "x".repeat(301) })).status).toBe(422);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await call(chat.POST as never, GUEST, { body: `m${i}` })).status);
    // 8 in 10 seconds: two are already spent.
    expect(codes).toEqual([201, 201, 201, 201, 201, 201, 429, 429]);
  });

  it("keeps a removed guest out", async () => {
    expect((await call(member.DELETE as never, GUEST, {}, { userId: HOST })).json.code).toBe("HOST_ONLY");
    expect((await call(member.DELETE as never, HOST, {}, { userId: GUEST })).status).toBe(200);
    const again = await call(join.POST as never, GUEST, {});
    expect(again.status).toBe(403);
    expect(again.json.code).toBe("REMOVED");
    expect((await call(chat.POST as never, GUEST, { body: "back" })).json.code).toBe("REMOVED");
    const room = await call(one.GET as never, GUEST);
    expect(room.json.data.viewer).toMatchObject({ removed: true, isMember: false });
    expect(room.json.data.media.src).toBeNull();
  });

  it("holds twenty people", async () => {
    const extra = Array.from({ length: 20 }, (_, i) => u(`seat${i}`));
    for (const id of extra) {
      await db.insert(schema.user).values({ id, name: id, email: `${id}@example.test`, emailVerified: true });
    }
    // The host has one seat, so nineteen more fit.
    for (const id of extra.slice(0, 19)) expect((await call(join.POST as never, id, {})).status).toBe(200);
    expect((await call(join.POST as never, extra[19]!, {})).json.code).toBe("PARTY_FULL");
    expect((await call(leave.POST as never, extra[0]!, {})).status).toBe(200);
    expect((await call(join.POST as never, extra[19]!, {})).status).toBe(200);
    expect((await call(one.GET as never, OTHER)).json.data.full).toBe(true);
    // Seats whose holders closed the tab are offered again, so the Join button is live.
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.partyMembers)
      .set({ joinedAt: new Date(Date.now() - 3 * 60_000).toISOString() })
      .where(eq(schema.partyMembers.userId, extra[1]!));
    expect((await call(one.GET as never, OTHER)).json.data.full).toBe(false);
    expect((await call(join.POST as never, OTHER, {})).status).toBe(200);
  });

  it("tells the room nothing when somebody who is not in it leaves", async () => {
    const { eq } = await import("drizzle-orm");
    const id = (await db.select().from(schema.parties).where(eq(schema.parties.token, token)))[0]!.id;
    const heard: unknown[] = [];
    const stop = bus.subscribe(`party:${id}:presence`, (f) => heard.push(f));
    await call(leave.POST as never, PREMIUM, {});
    await new Promise((r) => setTimeout(r, 50));
    stop();
    expect(heard).toEqual([]);
  });

  it("ends when the host leaves, or when the host has been gone too long", async () => {
    await call(leave.POST as never, HOST, {});
    const res = await call(join.POST as never, OTHER, {});
    expect(res.status).toBe(410);
    expect(res.json.code).toBe("PARTY_ENDED");

    const made = await create(HOST);
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.parties)
      .set({ hostSeenAt: new Date(Date.now() - 31 * 60_000).toISOString() })
      .where(eq(schema.parties.token, made.json.data.token));
    token = made.json.data.token;
    expect((await call(join.POST as never, OTHER, {})).json.code).toBe("PARTY_ENDED");
    expect(partyId).toBeTruthy();
  });
});
