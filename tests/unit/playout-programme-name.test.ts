import { describe, expect, it } from "vitest";

import { programmeName, remainderAfterShow, stripSlotCode } from "@/lib/playout/programme-name";

describe("stripSlotCode", () => {
  it("takes the office slot code off every shape the 24/7 library uses", () => {
    expect(stripSlotCode("C06 (EAFC WITH GREED)")).toBe("EAFC WITH GREED");
    expect(stripSlotCode("A05A (OTAKU AND CHILLS)")).toBe("OTAKU AND CHILLS");
    expect(stripSlotCode("C07-C08B (UNCUT AND UNCENSORED)")).toBe("UNCUT AND UNCENSORED");
    expect(stripSlotCode("B13-B14 ( NoBoneZ Clutch Mode Activated)")).toBe("NoBoneZ Clutch Mode Activated");
    expect(stripSlotCode("D20-D21B (NEED FOR SPEED )")).toBe("NEED FOR SPEED");
    expect(stripSlotCode("G03-G08A (FIST OF FURY 25)")).toBe("FIST OF FURY 25");
  });

  it("leaves a title that is not in that shape alone", () => {
    expect(stripSlotCode("Friday Night Finals")).toBe("Friday Night Finals");
    expect(stripSlotCode("Grand Final (Day 2)")).toBe("Grand Final (Day 2)");
    expect(stripSlotCode("2024 (Remastered)")).toBe("2024 (Remastered)");
  });
});

describe("remainderAfterShow", () => {
  it("returns what the file adds to the show's name, whatever the spelling", () => {
    expect(remainderAfterShow("M-Pro League CODM D3", "M-Pro League")).toBe("CODM D3");
    expect(remainderAfterShow("MPRO LEAGUE FREEFIRE LCQ GROUP A", "M-Pro League")).toBe("FREEFIRE LCQ GROUP A");
    expect(remainderAfterShow("MPRO LEAGUE CODM MATCHDAY 6  7", "M-Pro League")).toBe("CODM MATCHDAY 6 7");
  });

  it("returns null when the file is just the show's name, or a different name", () => {
    expect(remainderAfterShow("EAFC WITH GREED", "EAFC With Greed")).toBeNull();
    expect(remainderAfterShow("Timmyggz Elite Plays Live", "Timmyggz: Elite Plays Live")).toBeNull();
    expect(remainderAfterShow("OTAKU AND CHILLS", "Otaku & Chillz")).toBeNull();
    expect(remainderAfterShow("Apex Legends", "Need for Speed")).toBeNull();
    expect(remainderAfterShow("Anything", "")).toBeNull();
  });
});

describe("programmeName", () => {
  const show = { title: "M-Pro League" };

  it("a mapped programme is called by the show, with the file's extra words as the second line", () => {
    expect(
      programmeName({ title: "E03-E05A (M-Pro League CODM D3)", subtitle: "", show, episode: null }),
    ).toEqual({ title: "M-Pro League", subtitle: "CODM D3" });
  });

  it("a mapped episode wins the second line, then a subtitle the publisher sent", () => {
    expect(
      programmeName({
        title: "E03-E05A (M-Pro League CODM D3)",
        subtitle: "typed by an admin",
        show,
        episode: { seasonNumber: 1, episodeNumber: 3, title: "CODM Matchday 3" },
      }),
    ).toEqual({ title: "M-Pro League", subtitle: "S1E3 - CODM Matchday 3" });
    expect(
      programmeName({ title: "E03-E05A (M-Pro League CODM D3)", subtitle: "typed by an admin", show, episode: null }),
    ).toEqual({ title: "M-Pro League", subtitle: "typed by an admin" });
  });

  it("a renamed show renames every programme mapped to it", () => {
    expect(
      programmeName({ title: "C06 (EAFC WITH GREED)", subtitle: "", show: { title: "EA FC with Greed" }, episode: null }).title,
    ).toBe("EA FC with Greed");
  });

  it("an unmapped programme keeps its own title without the slot code", () => {
    expect(programmeName({ title: "C06 (EAFC WITH GREED)", subtitle: "", show: null, episode: null })).toEqual({
      title: "EAFC WITH GREED",
      subtitle: "",
    });
  });
});
