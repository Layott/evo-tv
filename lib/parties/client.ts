import type { MyParty, PartyMessage, PartyRoom, TargetType } from "./model";

/** The browser side of the watch party routes. Every refusal keeps its code (R35). */
export class PartyRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as
    | { status?: string; data?: T; code?: string; message?: string }
    | null;
  if (!res.ok || json?.status !== "ok") {
    throw new PartyRequestError(res.status, json?.code ?? "SERVER_ERROR", json?.message ?? "Something went wrong. Try again.");
  }
  return json.data as T;
}

const at = (token: string) => `/api/parties/${encodeURIComponent(token)}`;

export const fetchRoom = (token: string) => call<PartyRoom>("GET", at(token));
export const fetchMyParties = () => call<MyParty[]>("GET", "/api/parties");
export const startParty = (targetType: TargetType, targetId: string) =>
  call<{ token: string }>("POST", "/api/parties", { targetType, targetId });
export const joinRoom = (token: string) => call<PartyRoom>("POST", `${at(token)}/join`);
export const leaveRoom = (token: string) => call("POST", `${at(token)}/leave`);
export const endRoom = (token: string) => call("DELETE", at(token));
export const removeGuest = (token: string, userId: string) =>
  call("DELETE", `${at(token)}/members/${encodeURIComponent(userId)}`);
export const sendHostState = (token: string, playing: boolean, positionSec: number) =>
  call("POST", `${at(token)}/sync`, { playing, positionSec });
export const fetchPartyMessages = (token: string) => call<PartyMessage[]>("GET", `${at(token)}/messages`);
export const sendPartyChat = (token: string, body: string) =>
  call<PartyMessage>("POST", `${at(token)}/messages`, { body });
export const partyEventsUrl = (token: string) => `/api/sse/party/${encodeURIComponent(token)}`;
