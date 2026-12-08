import { describe, expect, it } from "vitest";

import { guessFromName, proposeMatches, seasonFromPath } from "@/lib/playout/episode-match";
import { chainFrom, clampInOut, dayBounds, dayRange, defaultNextStart, playedMs, shiftToDay } from "@/lib/playout/editor";
import { buildNew, buildPatched, type FileInfo, type Programme } from "@/lib/playout/programme";
import {
  checkChanges,
  checkLibrary,
  checkWindow,
  decodeCursor,
  encodeCursor,
  isSafeRelativePath,
} from "@/lib/playout/validate-sync";
import { isScope, SCOPES } from "@/lib/playout/key-format";

describe("episode numbers from file names", () => {
  it.each([
    ["One Piece 001.mp4", null, 1],
    ["One Piece - E01.mkv", null, 1],
    ["One Piece Ep 12.mp4", null, 12],
    ["One.Piece.Ep.7.1080p.mkv", null, 7],
    ["Show S02E05 [1080p] x264.mkv", 2, 5],
    ["Show 1x09.mp4", 1, 9],
    ["Naruto Episode 104 (2002) 720p.mp4", null, 104],
    ["Opening credits.mp4", null, null],
  ])("%s", (name, season, episode) => {
    expect(guessFromName(name)).toEqual({ season, episode });
  });

  it("reads the season from the folder part of the path", () => {
    expect(seasonFromPath("Season 2/One Piece 001.mp4")).toBe(2);
    expect(seasonFromPath("One Piece/S03/x.mp4")).toBe(3);
    expect(seasonFromPath("One Piece 001.mp4")).toBeNull();
  });
});

describe("proposing episodes for a season", () => {
  const eps = [1, 2, 3].map((n) => ({ id: `e${n}`, seasonNumber: 1, episodeNumber: n })).concat([{ id: "s2e1", seasonNumber: 2, episodeNumber: 1 }]);
  const f = (id: string, name: string, path = name) => ({ fileId: id, name, relativePath: path });

  it("matches by number and explains every refusal", () => {
    const out = proposeMatches(
      [f("a", "One Piece 001.mp4"), f("b", "One Piece 002.mp4"), f("c", "One Piece 009.mp4"), f("d", "Trailer.mp4"), f("e", "One Piece 002b.mp4"), f("g", "S02E01.mp4")],
      eps,
      1,
    );
    expect(out.map((o) => [o.fileId, o.episodeId, o.reason])).toEqual([
      ["a", "e1", "matched"],
      ["b", "e2", "matched"],
      ["c", null, "no_such_episode"],
      ["d", null, "no_number"],
      ["e", null, "duplicate"],
      ["g", null, "other_season"],
    ]);
  });

  it("keeps the order of the files it was given", () => {
    const out = proposeMatches([f("z", "Show 003.mp4"), f("y", "Show 001.mp4")], eps, 1);
    expect(out.map((o) => o.fileId)).toEqual(["z", "y"]);
    expect(out.map((o) => o.episodeId)).toEqual(["e3", "e1"]);
  });
});

describe("editor helpers", () => {
  it("plays the In/Out span, Out 0 meaning to the end", () => {
    expect(playedMs(60_000, 0, 0)).toBe(60_000);
    expect(playedMs(60_000, 10_000, 0)).toBe(50_000);
    expect(playedMs(60_000, 10_000, 40_000)).toBe(30_000);
    expect(playedMs(60_000, 0, 90_000)).toBe(60_000);
  });

  it("clamps In and Out inside the file", () => {
    expect(clampInOut(60_000, 90_000, 0)).toEqual({ inPointMs: 59_999, outPointMs: 0 });
    expect(clampInOut(60_000, 10_000, 60_000)).toEqual({ inPointMs: 10_000, outPointMs: 0 });
    expect(clampInOut(60_000, 10_000, 5_000)).toEqual({ inPointMs: 10_000, outPointMs: 0 });
    expect(clampInOut(60_000, -5, 30_000)).toEqual({ inPointMs: 0, outPointMs: 30_000 });
  });

  it("starts the next programme where the last one ends", () => {
    const day = "2026-12-08T23:00:00.000Z";
    expect(defaultNextStart([], day)).toBe(day);
    expect(defaultNextStart([{ id: "a", start: "2026-12-09T01:00:00.000Z", end: "2026-12-09T01:30:00.000Z" }], day)).toBe("2026-12-09T01:30:00.000Z");
  });

  it("chains times from a programme, keeping lengths, moving only what changes", () => {
    const d = (id: string, s: string, e: string) => ({ id, start: `2026-12-09T${s}:00.000Z`, end: `2026-12-09T${e}:00.000Z` });
    const day = [d("a", "10:00", "10:30"), d("b", "10:45", "11:05"), d("c", "11:05", "11:35"), d("e", "13:00", "13:10")];
    expect(chainFrom(day, "a")).toEqual([
      { id: "b", start: "2026-12-09T10:30:00.000Z", end: "2026-12-09T10:50:00.000Z" },
      { id: "c", start: "2026-12-09T10:50:00.000Z", end: "2026-12-09T11:20:00.000Z" },
      { id: "e", start: "2026-12-09T11:20:00.000Z", end: "2026-12-09T11:30:00.000Z" },
    ]);
    expect(chainFrom(day, "e")).toEqual([]);
    expect(chainFrom(day, "nope")).toEqual([]);
  });

  it("knows a channel day in Lagos time and shifts programmes between days", () => {
    expect(dayBounds("2026-12-09")).toEqual({ start: "2026-12-08T23:00:00.000Z", end: "2026-12-09T23:00:00.000Z" });
    expect(dayBounds("2026-13-09")).toBeNull();
    expect(dayBounds("nonsense")).toBeNull();
    expect(shiftToDay({ start: "2026-12-09T18:00:00.000Z", end: "2026-12-09T18:30:00.000Z" }, "2026-12-09", "2026-12-12")).toEqual({
      start: "2026-12-12T18:00:00.000Z",
      end: "2026-12-12T18:30:00.000Z",
    });
    expect(dayRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("building a programme", () => {
  const file: FileInfo = { fileId: "f1", name: "One Piece 001.mp4", durationMs: 24 * 60_000, showTitle: "One Piece", seasonNumber: 1, episodeNumber: 1, episodeTitle: "Romance Dawn" };
  const start = "2026-12-09T18:00:00.000Z";

  it("fills the title from the mapped show and the end from the file length", () => {
    const b = buildNew({ start, kind: "file", fileId: "f1" }, file, []);
    expect(b).toMatchObject({ ok: true, programme: { title: "One Piece", subtitle: "S1E1 - Romance Dawn", end: "2026-12-09T18:24:00.000Z", fileId: "f1", inPointMs: 0, outPointMs: 0 } });
  });

  it("respects In and Out and the admin's own words", () => {
    const b = buildNew({ start, kind: "file", fileId: "f1", inPointMs: 60_000, outPointMs: 11 * 60_000, title: "Custom", subtitle: "" }, file, []);
    expect(b).toMatchObject({ ok: true, programme: { title: "Custom", subtitle: "", end: "2026-12-09T18:10:00.000Z", inPointMs: 60_000, outPointMs: 660_000 } });
  });

  it("uses the file name when nothing is mapped", () => {
    const b = buildNew({ start, kind: "file", fileId: "f1" }, { ...file, showTitle: null, seasonNumber: null, episodeNumber: null }, []);
    expect(b).toMatchObject({ ok: true, programme: { title: "One Piece 001", subtitle: "" } });
  });

  it("refuses a file programme with no file and a live block with no known scene", () => {
    expect(buildNew({ start, kind: "file" }, null, [])).toMatchObject({ ok: false });
    expect(buildNew({ start, kind: "live", title: "Match", end: "2026-12-09T20:00:00.000Z", scene: "Nope" }, null, ["Match Desk"])).toMatchObject({ ok: false });
    expect(buildNew({ start, kind: "live", title: "Match", end: "2026-12-09T20:00:00.000Z", scene: "Match Desk" }, null, ["Match Desk"])).toMatchObject({
      ok: true,
      programme: { kind: "live", scene: "Match Desk", fileId: null },
    });
    expect(buildNew({ start, kind: "live", title: "Match", end: start, scene: "Match Desk" }, null, ["Match Desk"])).toMatchObject({ ok: false });
  });

  const existing: Programme = {
    start,
    end: "2026-12-09T18:24:00.000Z",
    title: "One Piece",
    subtitle: "S1E1",
    kind: "file",
    fileId: "f1",
    inPointMs: 0,
    outPointMs: 0,
    scene: null,
  };

  it("moves a programme keeping its length, and re-times it when the in/out changes", () => {
    const moved = buildPatched(existing, { start: "2026-12-09T19:00:00.000Z" }, file, []);
    expect(moved).toMatchObject({ ok: true, programme: { start: "2026-12-09T19:00:00.000Z", end: "2026-12-09T19:24:00.000Z" } });
    const cut = buildPatched(existing, { outPointMs: 10 * 60_000 }, file, []);
    expect(cut).toMatchObject({ ok: true, programme: { end: "2026-12-09T18:10:00.000Z", outPointMs: 600_000 } });
  });

  it("a new file takes its own title and length", () => {
    const f2: FileInfo = { fileId: "f2", name: "x.mp4", durationMs: 10 * 60_000, showTitle: "Naruto", seasonNumber: 1, episodeNumber: 2, episodeTitle: "" };
    const b = buildPatched(existing, { fileId: "f2" }, f2, []);
    expect(b).toMatchObject({ ok: true, programme: { title: "Naruto", subtitle: "S1E2", fileId: "f2", end: "2026-12-09T18:10:00.000Z" } });
  });

  it("a programme with an unknown file can still be moved", () => {
    const b = buildPatched({ ...existing, fileId: "ghost" }, { start: "2026-12-09T20:00:00.000Z" }, null, []);
    expect(b).toMatchObject({ ok: true, programme: { fileId: "ghost", end: "2026-12-09T20:24:00.000Z" } });
  });
});

describe("library body", () => {
  const lib = (over: Record<string, unknown> = {}) => ({
    format: "evotv-playout-library",
    version: 1,
    folders: [{ id: "f1", label: "One Piece" }],
    scenes: ["Live Studio", "Live Studio"],
    files: [{ id: "a1", folderId: "f1", relativePath: "Season 1/One Piece 001.mp4", name: "One Piece 001.mp4", durationMs: 1_440_000, sizeBytes: 7, modifiedAt: "2026-12-01T00:00:00Z" }],
    ...over,
  });

  it("accepts the contract example and dedupes scenes", () => {
    const r = checkLibrary(lib());
    expect(r.ok && r.library.scenes).toEqual(["Live Studio"]);
    expect(r.ok && r.library.files[0].modifiedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it.each([
    ["C:/Videos/x.mp4"],
    ["/abs/x.mp4"],
    ["..\\x.mp4"],
    ["a/../../x.mp4"],
    ["a//x.mp4"],
    ["a\\b.mp4"],
  ])("refuses the path %s", (relativePath) => {
    expect(isSafeRelativePath(relativePath)).toBe(false);
    const f = lib().files[0];
    expect(checkLibrary(lib({ files: [{ ...f, relativePath }] })).ok).toBe(false);
  });

  it("folder labels and file names are plain names, never paths", () => {
    const f = lib().files[0];
    for (const label of ["D:\Anime\One Piece", "Anime/One Piece", "C:", ".."]) {
      expect(checkLibrary(lib({ folders: [{ id: "f1", label }] })).ok, label).toBe(false);
    }
    expect(checkLibrary(lib({ folders: [{ id: "f1", label: "One Piece (1999)" }] })).ok).toBe(true);
    expect(checkLibrary(lib({ files: [{ ...f, name: "Season 1/One Piece 001.mp4" }] })).ok).toBe(false);
  });

  it("refuses a file in an unknown folder, duplicates and a wrong format", () => {
    const f = lib().files[0];
    expect(checkLibrary(lib({ files: [{ ...f, folderId: "nope" }] })).ok).toBe(false);
    expect(checkLibrary(lib({ files: [f, f] })).ok).toBe(false);
    expect(checkLibrary(lib({ format: "other" })).ok).toBe(false);
    expect(checkLibrary(lib({ files: [{ ...f, durationMs: -1 }] })).ok).toBe(false);
  });
});

describe("changes body", () => {
  const now = new Date("2026-12-08T12:00:00.000Z");
  const it1 = { id: "a", start: "2026-12-09T10:00:00.000Z", end: "2026-12-09T10:30:00.000Z", title: "T", subtitle: "", kind: "file", fileId: "f1", inPointMs: 0, outPointMs: 0, scene: null, updatedAt: "2026-12-08T11:00:00.000Z" };

  it("parses items and deletions and clamps future timestamps to now", () => {
    const r = checkChanges({ items: [{ ...it1, updatedAt: "2099-01-01T00:00:00Z" }], deletions: [{ id: "z", deletedAt: "2099-01-01T00:00:00Z" }] }, now);
    expect(r.ok && r.items[0].updatedAt.toISOString()).toBe(now.toISOString());
    expect(r.ok && r.deletions[0].deletedAt.toISOString()).toBe(now.toISOString());
  });

  it("holds a push to the same rules as the editor", () => {
    const bad = (x: object) => checkChanges({ items: [{ ...it1, ...x }] }, now).ok;
    expect(bad({})).toBe(true);
    expect(bad({ end: it1.start })).toBe(false);
    expect(bad({ kind: "live", fileId: "f1", scene: "S" })).toBe(false);
    expect(bad({ kind: "file", scene: "S" })).toBe(false);
    expect(bad({ inPointMs: 5000, outPointMs: 4000 })).toBe(false);
    expect(bad({ title: "" })).toBe(false);
    expect(checkChanges({ items: [it1, it1] }, now).ok).toBe(false);
    expect(checkChanges({ items: [it1], deletions: [{ id: "a", deletedAt: it1.updatedAt }] }, now).ok).toBe(false);
  });

  it("round-trips the cursor and refuses anything else", () => {
    expect(decodeCursor(encodeCursor(42))).toBe(42);
    expect(decodeCursor(encodeCursor(0))).toBe(0);
    expect(decodeCursor("garbage")).toBeNull();
    expect(decodeCursor(Buffer.from("c1.-5").toString("base64url"))).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });

  it("checks the pull window", () => {
    expect(checkWindow("2026-12-08T00:00:00Z", "2026-12-09T00:00:00Z").ok).toBe(true);
    expect(checkWindow(null, "2026-12-09T00:00:00Z").ok).toBe(false);
    expect(checkWindow("2026-12-09T00:00:00Z", "2026-12-08T00:00:00Z").ok).toBe(false);
    expect(checkWindow("2026-01-01T00:00:00Z", "2026-06-01T00:00:00Z").ok).toBe(false);
  });
});

describe("key scopes", () => {
  it("knows library and sync alongside the first two", () => {
    expect([...SCOPES]).toEqual(["schedule", "now-airing", "library", "sync"]);
    expect(isScope("library") && isScope("sync")).toBe(true);
    expect(isScope("admin")).toBe(false);
  });
});

import { addDays, channelDay, channelTimeToIso, clockInChannel, formatDuration, parseDuration } from "@/lib/playout/format";

describe("schedule screen time formats", () => {
  it("writes and reads durations", () => {
    expect(formatDuration(1_440_000)).toBe("24:00");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
    expect(parseDuration("24:00")).toBe(1_440_000);
    expect(parseDuration("1:02:05")).toBe(3_725_000);
    expect(parseDuration("90")).toBe(90_000);
    expect(parseDuration("1:75")).toBeNull();
    expect(parseDuration("abc")).toBeNull();
    expect(parseDuration("")).toBeNull();
  });

  it("reads typed times as channel (Lagos) time", () => {
    expect(channelTimeToIso("2026-12-09", "20:30")).toBe("2026-12-09T19:30:00.000Z");
    expect(channelTimeToIso("2026-12-09", "00:00")).toBe("2026-12-08T23:00:00.000Z");
    expect(channelTimeToIso("2026-12-09", "25:00")).toBe("2026-12-10T00:00:00.000Z");
    expect(channelTimeToIso("2026-12-09", "99:00")).toBeNull();
    expect(channelTimeToIso("bad", "10:00")).toBeNull();
    expect(clockInChannel("2026-12-09T19:30:00.000Z")).toBe("20:30");
    expect(channelDay("2026-12-09T23:30:00.000Z")).toBe("2026-12-10");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
