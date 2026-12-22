import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getEntitlements } from "@/lib/api/entitlements";
import { generateId } from "@/lib/api/ids";
import { effectiveChatRules, readChatRules } from "@/lib/api/chat-rules";
import { refusalMessage, screenMessage } from "@/lib/chat/rules";
import { isChatBlocked } from "@/lib/sanctions";
import { hitShared } from "@/lib/rate-limit";
import { emit } from "@/lib/sse/bus";
import { members as present } from "@/lib/sse/presence";

import { PartyError } from "./http";
import { mediaFor, type Watcher } from "./media";
import {
  HOST_AWAY_END_MS,
  PARTY_MAX_MEMBERS,
  type MyParty,
  type PartyMember,
  type PartyMessage,
  type PartyRoom,
  type TargetType,
} from "./model";
import { expectedPosition, type SyncState } from "./sync";

/**
 * The watch party model: the only writer of parties, party_members and party_messages.
 *
 * Leaving: a guest who leaves may come back; a guest the host removes may not. The host leaving ends the party,
 * because only Premium Plus may host and a guest may not hold it.
 */

type Party = typeof schema.parties.$inferSelect;
type Member = typeof schema.partyMembers.$inferSelect;

export const partyTopic = (id: string) => `party:${id}`;
export const partyPresence = (id: string) => `party:${id}`;

async function limit(key: string, max: number, windowMs: number): Promise<void> {
  const r = await hitShared(`parties:${key}`, max, windowMs);
  if (!r.ok) throw new PartyError("RATE_LIMITED", undefined, r.retryAfterSec);
}

async function endRow(id: string): Promise<void> {
  await db
    .update(schema.parties)
    .set({ endedAt: new Date().toISOString(), playing: false })
    .where(and(eq(schema.parties.id, id), isNull(schema.parties.endedAt)));
  emit(`${partyTopic(id)}:ended`, { type: "ended" });
}

const hostGone = (p: Party, now = Date.now()) =>
  !p.endedAt && now - Date.parse(p.hostSeenAt ?? p.startedAt) > HOST_AWAY_END_MS;

export async function partyByToken(token: string): Promise<Party & { token: string; targetType: TargetType; targetId: string }> {
  const p = (await db.select().from(schema.parties).where(eq(schema.parties.token, token)).limit(1))[0];
  if (!p || !p.token || !p.targetType || !p.targetId) throw new PartyError("PARTY_NOT_FOUND");
  if (hostGone(p)) {
    await endRow(p.id);
    p.endedAt = new Date().toISOString();
  }
  return p as Party & { token: string; targetType: TargetType; targetId: string };
}

async function memberRow(partyId: string, userId: string): Promise<Member | undefined> {
  return (
    await db
      .select()
      .from(schema.partyMembers)
      .where(and(eq(schema.partyMembers.partyId, partyId), eq(schema.partyMembers.userId, userId)))
      .limit(1)
  )[0];
}

const isActive = (m: Member | undefined) => Boolean(m && !m.leftAt && !m.removedAt);

/** Seats held by people who closed the tab without leaving. They are given back to whoever asks for one. */
function idleSeats<T extends { userId: string; joinedAt: string }>(active: T[], party: Party, here: Set<string>): T[] {
  const old = Date.now() - 2 * 60_000;
  return active.filter((r) => r.userId !== party.hostUserId && !here.has(r.userId) && Date.parse(r.joinedAt) < old);
}

/** An open party this person is in, or a refusal that says why not. */
export async function requireMember(token: string, userId: string) {
  const party = await partyByToken(token);
  if (party.endedAt) throw new PartyError("PARTY_ENDED");
  const m = await memberRow(party.id, userId);
  if (m?.removedAt) throw new PartyError("REMOVED");
  if (!isActive(m)) throw new PartyError("NOT_A_MEMBER");
  return party;
}

async function requireHost(token: string, userId: string) {
  const party = await partyByToken(token);
  if (party.hostUserId !== userId) throw new PartyError("HOST_ONLY");
  if (party.endedAt) throw new PartyError("PARTY_ENDED");
  return party;
}

/** Where the host is at this moment, for somebody arriving or reconnecting. */
export function currentSync(p: Party, now = Date.now()): SyncState | null {
  if (p.targetType === "stream") return null;
  const state = { playing: p.playing, positionSec: p.positionSec, seq: p.stateSeq };
  if (!p.playing || !p.stateAt) return state;
  const elapsed = now - Date.parse(p.stateAt);
  return { ...state, positionSec: expectedPosition(state, elapsed) };
}

/** Asked before the body is read, so somebody who may not host hears that and nothing else. */
export async function requireHostPlan(user: Watcher): Promise<void> {
  if (!(await getEntitlements(user.id, user.role)).hostWatchParty) throw new PartyError("PLAN_REQUIRED");
}

export async function createParty(
  user: Watcher & { name?: string | null },
  input: { targetType: TargetType; targetId: string; name?: string },
): Promise<{ token: string }> {
  await requireHostPlan(user);
  await limit(`create:${user.id}`, 10, 60 * 60_000);
  const media = await mediaFor(input.targetType, input.targetId, user);
  if (media.locked) throw new PartyError("NOT_WATCHABLE");

  const id = generateId("party");
  const token = randomBytes(18).toString("base64url");
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.insert(schema.parties).values({
      id,
      token,
      name: input.name ?? media.title.slice(0, 80),
      hostUserId: user.id,
      targetType: input.targetType,
      targetId: input.targetId,
      maxMembers: PARTY_MAX_MEMBERS,
      stateAt: now,
      hostSeenAt: now,
    });
    await tx.insert(schema.partyMembers).values({ partyId: id, userId: user.id });
  });
  return { token };
}

async function memberList(party: Party): Promise<Array<PartyMember & { joinedAt: string }>> {
  const [rows, here] = await Promise.all([
    db
      .select({
        userId: schema.partyMembers.userId,
        name: schema.user.name,
        handle: schema.user.handle,
        avatarUrl: schema.user.image,
        joinedAt: schema.partyMembers.joinedAt,
      })
      .from(schema.partyMembers)
      .innerJoin(schema.user, eq(schema.user.id, schema.partyMembers.userId))
      .where(
        and(
          eq(schema.partyMembers.partyId, party.id),
          isNull(schema.partyMembers.leftAt),
          isNull(schema.partyMembers.removedAt),
        ),
      )
      .orderBy(asc(schema.partyMembers.joinedAt)),
    present(partyPresence(party.id)),
  ]);
  const online = new Set(here.map((h) => h.key));
  return rows.map((r) => ({ ...r, isHost: r.userId === party.hostUserId, here: online.has(r.userId) }));
}

/** The room as this caller may see it. Signed out gets what it is, and nothing to play. */
export async function getRoom(token: string, user: Watcher | null): Promise<PartyRoom> {
  const party = await partyByToken(token);
  const mine = user ? await memberRow(party.id, user.id) : undefined;
  const removed = Boolean(mine?.removedAt);
  const isMember = !party.endedAt && isActive(mine);
  const list = await memberList(party);
  const host = (
    await db
      .select({ name: schema.user.name, handle: schema.user.handle, avatarUrl: schema.user.image })
      .from(schema.user)
      .where(eq(schema.user.id, party.hostUserId))
      .limit(1)
  )[0];
  const media = await mediaFor(party.targetType, party.targetId, user);
  // Only somebody in the room is handed something to play inside it.
  const shown = isMember ? media : { ...media, src: null };
  return {
    token: party.token,
    name: party.name,
    ended: Boolean(party.endedAt),
    host: host ?? { name: "Host", handle: null, avatarUrl: null },
    media: shown,
    memberCount: list.length,
    maxMembers: party.maxMembers,
    full: list.length - idleSeats(list, party, new Set(list.filter((m) => m.here).map((m) => m.userId))).length
      >= party.maxMembers,
    viewer: {
      signedIn: Boolean(user),
      isHost: user?.id === party.hostUserId,
      isMember,
      removed,
      userId: user?.id ?? null,
    },
    members: isMember ? list.map(({ joinedAt: _joined, ...m }) => m) : [],
    sync: isMember ? currentSync(party) : null,
  };
}

export async function joinParty(token: string, user: Watcher): Promise<void> {
  await limit(`join:${user.id}`, 20, 10 * 60_000);
  const party = await partyByToken(token);
  if (party.endedAt) throw new PartyError("PARTY_ENDED");
  const here = new Set((await present(partyPresence(party.id))).map((h) => h.key));

  const joined = await db.transaction(async (tx) => {
    // The party row is the lock, so two people cannot take the last seat.
    await tx.select({ id: schema.parties.id }).from(schema.parties).where(eq(schema.parties.id, party.id)).for("update");
    const rows = await tx.select().from(schema.partyMembers).where(eq(schema.partyMembers.partyId, party.id));
    const mine = rows.find((r) => r.userId === user.id);
    if (mine?.removedAt) throw new PartyError("REMOVED");
    if (isActive(mine)) return false;
    let active = rows.filter(isActive);
    if (active.length >= party.maxMembers) {
      const idle = idleSeats(active, party, here);
      if (idle.length === 0) throw new PartyError("PARTY_FULL");
      await tx
        .update(schema.partyMembers)
        .set({ leftAt: new Date().toISOString() })
        .where(
          and(
            eq(schema.partyMembers.partyId, party.id),
            inArray(
              schema.partyMembers.userId,
              idle.map((r) => r.userId),
            ),
          ),
        );
    }
    await tx
      .insert(schema.partyMembers)
      .values({ partyId: party.id, userId: user.id })
      .onConflictDoUpdate({
        target: [schema.partyMembers.partyId, schema.partyMembers.userId],
        set: { leftAt: null, joinedAt: new Date().toISOString() },
      });
    return true;
  });
  if (joined) emit(`${partyTopic(party.id)}:presence`, { type: "members" });
}

export async function leaveParty(token: string, userId: string): Promise<void> {
  const party = await partyByToken(token);
  if (party.endedAt) return;
  if (party.hostUserId === userId) return endRow(party.id);
  const left = await db
    .update(schema.partyMembers)
    .set({ leftAt: new Date().toISOString() })
    .where(
      and(
        eq(schema.partyMembers.partyId, party.id),
        eq(schema.partyMembers.userId, userId),
        isNull(schema.partyMembers.leftAt),
      ),
    )
    .returning({ userId: schema.partyMembers.userId });
  // Somebody who was not in the room cannot make the whole room reload.
  if (left.length > 0) emit(`${partyTopic(party.id)}:presence`, { type: "members" });
}

export async function endParty(token: string, userId: string): Promise<void> {
  const party = await requireHost(token, userId);
  await endRow(party.id);
}

export async function removeMember(token: string, hostId: string, userId: string): Promise<void> {
  const party = await requireHost(token, hostId);
  if (userId === hostId) throw new PartyError("VALIDATION_FAILED", "End the party instead.");
  const now = new Date().toISOString();
  const done = await db
    .update(schema.partyMembers)
    .set({ removedAt: now, leftAt: now })
    .where(and(eq(schema.partyMembers.partyId, party.id), eq(schema.partyMembers.userId, userId)))
    .returning({ userId: schema.partyMembers.userId });
  if (done.length === 0) throw new PartyError("NOT_A_MEMBER", "That person is not in this party.");
  emit(`${partyTopic(party.id)}:presence`, { type: "removed", userId });
}

export async function hostSync(
  token: string,
  userId: string,
  input: { playing: boolean; positionSec: number },
): Promise<SyncState> {
  await limit(`sync:${userId}`, 120, 60_000);
  const party = await requireHost(token, userId);
  if (party.targetType === "stream") throw new PartyError("LIVE_PARTY");
  const now = new Date().toISOString();
  const [row] = await db
    .update(schema.parties)
    .set({
      playing: input.playing,
      positionSec: input.positionSec,
      stateAt: now,
      hostSeenAt: now,
      stateSeq: sql`${schema.parties.stateSeq} + 1`,
    })
    .where(eq(schema.parties.id, party.id))
    .returning({ seq: schema.parties.stateSeq });
  const state: SyncState = { playing: input.playing, positionSec: input.positionSec, seq: row!.seq };
  emit(`${partyTopic(party.id)}:sync`, { type: "sync", ...state });
  return state;
}

export async function touchHost(partyId: string): Promise<void> {
  await db
    .update(schema.parties)
    .set({ hostSeenAt: new Date().toISOString() })
    .where(eq(schema.parties.id, partyId));
}

const messageColumns = {
  id: schema.partyMessages.id,
  userId: schema.partyMessages.userId,
  body: schema.partyMessages.body,
  createdAt: schema.partyMessages.createdAt,
  userName: schema.user.name,
  userAvatarUrl: schema.user.image,
};

export async function listMessages(token: string, userId: string): Promise<PartyMessage[]> {
  const party = await requireMember(token, userId);
  const rows = await db
    .select(messageColumns)
    .from(schema.partyMessages)
    .innerJoin(schema.user, eq(schema.user.id, schema.partyMessages.userId))
    .where(eq(schema.partyMessages.partyId, party.id))
    .orderBy(desc(schema.partyMessages.createdAt))
    .limit(100);
  return rows.reverse();
}

export async function postMessage(token: string, userId: string, body: string): Promise<PartyMessage> {
  const party = await requireMember(token, userId);
  if (await isChatBlocked(userId)) throw new PartyError("CHAT_BLOCKED");
  await limit(`chat:${userId}`, 8, 10_000);
  // The same words the channel refuses are refused here.
  const rules =
    party.targetType === "stream" ? await effectiveChatRules(party.targetId) : await readChatRules(null);
  const verdict = screenMessage(body, rules);
  if (!verdict.allowed) throw new PartyError("MESSAGE_REFUSED", refusalMessage(verdict));

  const id = generateId("pmsg");
  await db.insert(schema.partyMessages).values({ id, partyId: party.id, userId, body });
  const [message] = await db
    .select(messageColumns)
    .from(schema.partyMessages)
    .innerJoin(schema.user, eq(schema.user.id, schema.partyMessages.userId))
    .where(eq(schema.partyMessages.id, id));
  emit(`${partyTopic(party.id)}:chat`, { type: "message", message });
  return message!;
}

/** Open parties this person hosts or has joined. */
export async function myParties(user: Watcher): Promise<MyParty[]> {
  const rows = await db
    .select({ party: schema.parties, hostName: schema.user.name })
    .from(schema.partyMembers)
    .innerJoin(schema.parties, eq(schema.parties.id, schema.partyMembers.partyId))
    .innerJoin(schema.user, eq(schema.user.id, schema.parties.hostUserId))
    .where(
      and(
        eq(schema.partyMembers.userId, user.id),
        isNull(schema.partyMembers.leftAt),
        isNull(schema.partyMembers.removedAt),
        isNull(schema.parties.endedAt),
      ),
    )
    .orderBy(desc(schema.parties.startedAt))
    .limit(20);

  const out: MyParty[] = [];
  for (const { party, hostName } of rows) {
    if (!party.token || !party.targetType || !party.targetId) continue;
    if (hostGone(party)) {
      await endRow(party.id);
      continue;
    }
    const media = await mediaFor(party.targetType, party.targetId, user);
    out.push({
      token: party.token,
      name: party.name,
      isHost: party.hostUserId === user.id,
      hostName,
      title: media.title,
      thumbnailUrl: media.thumbnailUrl,
      memberCount: (await memberList(party)).length,
      startedAt: party.startedAt,
    });
  }
  return out;
}
