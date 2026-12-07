import { normaliseRungSelection, rungEncodeFor, type RungEncode, type RungSuffix } from "@/lib/video/rungs";
import type { Platform } from "./platforms";

/**
 * What the relay and the transcoder are told, decided in one place.
 *
 * The agents (deploy/restream/*.mjs) poll `/api/internal/restream/plan`. The
 * database rows go through these functions so "which destinations run for which
 * stream" is one rule, not a query in a handler and a second guess in a script.
 */
export interface PlanStream {
  id: string;
  isLive: boolean;
  deletedAt: string | null;
  ingestKind: string;
  serverLadderEnabled: boolean;
  serverLadderRungs: string[] | null;
}

export interface PlanDestination {
  id: string;
  streamId: string;
  platform: Platform;
  label: string;
  ingestUrl: string;
  enabled: boolean;
}

/** A stream the server relays for: on air, ours (nginx-rtmp), not deleted. */
export function streamIsRelayable(s: Pick<PlanStream, "isLive" | "deletedAt" | "ingestKind">): boolean {
  return s.isLive && !s.deletedAt && s.ingestKind === "rtmp";
}

/** Enabled destinations of relayable streams. Disabled ones and streams off air yield nothing, so the relay stops them. */
export function destinationsToRelay<D extends PlanDestination>(streams: PlanStream[], destinations: D[]): D[] {
  const relayable = new Set(streams.filter(streamIsRelayable).map((s) => s.id));
  return destinations.filter((d) => d.enabled && relayable.has(d.streamId));
}

export interface LadderPlanItem {
  streamId: string;
  rungs: RungEncode[];
}

/** Streams that need the transcoder: on air, ladder switched on. Rungs come out in ladder order. */
export function ladderToRun(streams: PlanStream[]): LadderPlanItem[] {
  return streams
    .filter((s) => streamIsRelayable(s) && s.serverLadderEnabled)
    .map((s) => ({ streamId: s.id, rungs: rungEncodeFor(normaliseRungSelection(s.serverLadderRungs) as RungSuffix[]) }));
}

/**
 * Replace every secret in a piece of text (ffmpeg stderr, an error message)
 * before it is stored or shown. Keys shorter than 4 characters are ignored so a
 * degenerate value cannot blank the whole message.
 */
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join("[key]");
  }
  return out;
}
