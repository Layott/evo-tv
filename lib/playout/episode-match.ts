/**
 * Reading an episode number out of a file name, and proposing which episode of a
 * season each file is. Pure, so the admin screen and the tests call the same code.
 *
 * Recognised, in this order of trust:
 *   S01E03, 1x03          season and episode
 *   Ep 3, Ep.3, Episode 3, E03
 *   a bare number such as "One Piece 001.mp4" (the last one that is not a
 *   resolution, a codec, a year or a bracketed tag)
 */
export interface NameGuess {
  episode: number | null;
  season: number | null;
}

function stripNoise(name: string): string {
  return name
    .replace(/\.[A-Za-z0-9]{2,4}$/, "") // extension
    .replace(/[[(][^\])]*[\])]/g, " ") // [Group] (1080p) tags
    .replace(/\b(?:2160|1440|1080|720|576|480|360)[pi]\b/gi, " ")
    .replace(/\b[xh]\.?26[45]\b/gi, " ")
    .replace(/\b(?:hevc|aac|ac3|flac|web[- ]?dl|bluray|bdrip|webrip|hdtv)\b/gi, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ");
}

export function guessFromName(fileName: string): NameGuess {
  const s = stripNoise(fileName);

  const se = /\bS(\d{1,2})[ ._-]*E(\d{1,4})\b/i.exec(s) ?? /\b(\d{1,2})x(\d{1,4})\b/i.exec(s);
  if (se) return { season: Number(se[1]), episode: Number(se[2]) };

  const ep = /\bep(?:isode)?[ ._-]*(\d{1,4})\b/i.exec(s) ?? /\bE(\d{1,4})\b/i.exec(s);
  if (ep) return { season: null, episode: Number(ep[1]) };

  const bare = [...s.matchAll(/(?<![\d])(\d{1,4})(?![\d])/g)].map((m) => Number(m[1])).filter((n) => n > 0);
  return { season: null, episode: bare.length ? bare[bare.length - 1] : null };
}

/** A season number from the folder part of a relative path ("Season 2", "S02"). */
export function seasonFromPath(relativePath: string): number | null {
  const parts = relativePath.split("/").slice(0, -1);
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = /^(?:season|series|s)[ ._-]*(\d{1,2})$/i.exec(parts[i].trim());
    if (m) return Number(m[1]);
  }
  return null;
}

export interface MatchFile {
  fileId: string;
  name: string;
  relativePath: string;
}

export interface MatchEpisode {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
}

export type MatchReason = "matched" | "no_number" | "no_such_episode" | "duplicate" | "other_season";

export interface Proposal {
  fileId: string;
  /** The episode number read from the name, if any. */
  number: number | null;
  episodeId: string | null;
  reason: MatchReason;
}

/**
 * Propose an episode of `seasonNumber` for each file. A file that names a
 * different season than the one chosen is left unmatched (`other_season`) so a
 * mixed folder is not silently pushed onto one season. When two files claim the
 * same episode the first by name keeps it and the rest are flagged `duplicate`.
 */
export function proposeMatches(files: MatchFile[], episodes: MatchEpisode[], seasonNumber: number): Proposal[] {
  const bySeasonEp = new Map<number, string>();
  for (const e of episodes) if (e.seasonNumber === seasonNumber) bySeasonEp.set(e.episodeNumber, e.id);

  const ordered = [...files].sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));
  const taken = new Set<number>();
  const out = new Map<string, Proposal>();
  for (const f of ordered) {
    const g = guessFromName(f.name);
    const fileSeason = g.season ?? seasonFromPath(f.relativePath);
    if (g.episode == null) {
      out.set(f.fileId, { fileId: f.fileId, number: null, episodeId: null, reason: "no_number" });
      continue;
    }
    if (fileSeason != null && fileSeason !== seasonNumber) {
      out.set(f.fileId, { fileId: f.fileId, number: g.episode, episodeId: null, reason: "other_season" });
      continue;
    }
    const id = bySeasonEp.get(g.episode);
    if (!id) {
      out.set(f.fileId, { fileId: f.fileId, number: g.episode, episodeId: null, reason: "no_such_episode" });
      continue;
    }
    if (taken.has(g.episode)) {
      out.set(f.fileId, { fileId: f.fileId, number: g.episode, episodeId: null, reason: "duplicate" });
      continue;
    }
    taken.add(g.episode);
    out.set(f.fileId, { fileId: f.fileId, number: g.episode, episodeId: id, reason: "matched" });
  }
  return files.map((f) => out.get(f.fileId)!);
}
