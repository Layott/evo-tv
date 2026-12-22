import { describe, expect, it } from "vitest";

import { slugify } from "@/lib/slug";
import { showArtBySlug } from "@/lib/epg/artwork";

describe("slugify", () => {
  it("drops apostrophes and reads & as and", () => {
    expect(slugify("Sucre's Space")).toBe("sucres-space");
    expect(slugify("Sucre\u2019s Space")).toBe("sucres-space");
    expect(slugify("Otaku & Chillz")).toBe("otaku-and-chillz");
    expect(slugify("R&D")).toBe("r-and-d");
  });

  it("keeps the dull rule for everything else", () => {
    expect(slugify("Timmyggz: Elite Plays Live")).toBe("timmyggz-elite-plays-live");
    expect(slugify("M-Pro League")).toBe("m-pro-league");
    expect(slugify("  Otáku  Chillz!! ")).toBe("otaku-chillz");
    expect(slugify("!!!")).toBe("");
  });

  it("a show created under a registry title lands on the registry's published address", () => {
    for (const title of ["Sucre's Space", "Otaku & Chillz"]) {
      expect(showArtBySlug(slugify(title))?.title).toBe(title);
    }
  });
});
