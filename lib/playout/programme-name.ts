/**
 * What a published programme is called in the guide. Pure, so the schedule API,
 * the EPG, the show page and the app all get one answer, and the tests call the
 * same code.
 *
 * THE RULE
 *   A programme whose library file an admin mapped to a show is called by the
 *   show's name, read on every request: rename the show and every guide row
 *   follows. The second line is, in order: the mapped episode
 *   ("S1E3 - Title"), the subtitle the publisher sent, or what the file's own
 *   name adds to the show's name (show "M-Pro League", file
 *   "M-Pro League CODM D3" -> "CODM D3").
 *
 *   An unmapped programme keeps the title the publisher sent, with the office's
 *   slot code taken off: the 24/7 library names files "C06 (EAFC WITH GREED)",
 *   and a viewer should read "EAFC WITH GREED".
 */
import { episodeSubtitle } from "./editor";

/** The show a programme's file is mapped to, as the guide needs it. */
export interface MappedShow {
  title: string;
}

export interface MappedEpisode {
  seasonNumber: number;
  episodeNumber: number;
  title: string;
}

/**
 * "C06 (EAFC WITH GREED)" -> "EAFC WITH GREED". Also "A05A (...)", "C07-C08B (...)",
 * "B13-B14 ( NoBoneZ ... )". Anything not in that shape comes back unchanged.
 */
export function stripSlotCode(title: string): string {
  const m = /^\s*[A-Z]\d{1,2}[A-Z]?(?:\s*-\s*[A-Z]\d{1,2}[A-Z]?)?\s*\(\s*(.+?)\s*\)\s*$/.exec(title);
  return (m ? m[1] : title).trim();
}

/** Letters and digits only, lower case, "&" read as "and": how two spellings of a name are compared. */
function fold(s: string): string {
  return s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
}

/**
 * What `name` says beyond `showTitle`, when it starts with the show's name.
 * ("M-Pro League CODM D3", "M-Pro League") -> "CODM D3". Null when the name is
 * the show's name, or does not start with it.
 */
export function remainderAfterShow(name: string, showTitle: string): string | null {
  const want = fold(showTitle);
  if (!want) return null;
  let matched = 0;
  let i = 0;
  for (; i < name.length && matched < want.length; i++) {
    const piece = fold(name[i]);
    if (!piece) continue;
    if (want.startsWith(piece, matched)) matched += piece.length;
    else return null;
  }
  if (matched < want.length) return null;
  const rest = name
    .slice(i)
    .replace(/^[\s\-:|,.]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return rest.length > 0 ? rest : null;
}

export interface NamingInput {
  /** The title the publisher (plugin or editor) stored. */
  title: string;
  subtitle: string;
  show: MappedShow | null;
  episode: MappedEpisode | null;
}

export function programmeName(p: NamingInput): { title: string; subtitle: string } {
  const own = stripSlotCode(p.title);
  if (!p.show) return { title: own, subtitle: p.subtitle };
  const subtitle = p.episode
    ? episodeSubtitle(p.episode.seasonNumber, p.episode.episodeNumber, p.episode.title)
    : p.subtitle.trim() || remainderAfterShow(own, p.show.title) || "";
  return { title: p.show.title, subtitle };
}
