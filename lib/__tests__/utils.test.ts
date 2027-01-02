import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  slugify,
  fmt,
  ratingColorClass,
  lastVisitedColorClass,
  computeOverall,
  computeLensScore,
  computeOverallForPlaceTypes,
  getPlaceTypes,
  normalizePlaceType,
  normalizePlaceTypes,
  normalizeSoundLevel,
  requiresCuisine,
  LENS_WEIGHTS,
  CUISINES,
  PLACE_TYPES,
  SOUND_LEVELS,
} from "@/lib/utils";

describe("slugify", () => {
  it("lowercases and hyphenates spaces", () => {
    expect(slugify("San Francisco")).toBe("san-francisco");
  });

  it("trims leading and trailing whitespace", () => {
    expect(slugify("  hello world  ")).toBe("hello-world");
  });

  it("removes special characters", () => {
    expect(slugify("New York!")).toBe("new-york");
  });

  it("collapses multiple non-alphanumeric chars into one hyphen", () => {
    expect(slugify("foo & bar")).toBe("foo-bar");
  });

  it("strips leading and trailing hyphens", () => {
    expect(slugify("---hello---")).toBe("hello");
  });

  it("handles already-slugified input", () => {
    expect(slugify("new-york")).toBe("new-york");
  });

  it("returns empty string for all-special input", () => {
    expect(slugify("!!!")).toBe("");
  });
});

describe("fmt", () => {
  it("returns — for null", () => {
    expect(fmt(null)).toBe("—");
  });

  it("returns — for undefined", () => {
    expect(fmt(undefined)).toBe("—");
  });

  it("formats a number to 1 decimal by default", () => {
    expect(fmt(8)).toBe("8.0");
  });

  it("respects a custom digits argument", () => {
    expect(fmt(8.567, 2)).toBe("8.57");
  });

  it("formats zero", () => {
    expect(fmt(0)).toBe("0.0");
  });

  it("formats negative numbers", () => {
    expect(fmt(-3.5)).toBe("-3.5");
  });
});

describe("ratingColorClass", () => {
  it("returns stone-400 for null", () => {
    expect(ratingColorClass(null)).toBe("text-stone-400");
  });

  it("returns stone-400 for undefined", () => {
    expect(ratingColorClass(undefined)).toBe("text-stone-400");
  });

  it("returns emerald-600 font-semibold for 9+", () => {
    expect(ratingColorClass(9)).toBe("text-emerald-600 font-semibold");
    expect(ratingColorClass(10)).toBe("text-emerald-600 font-semibold");
  });

  it("returns emerald-500 for 8–8.9", () => {
    expect(ratingColorClass(8)).toBe("text-emerald-500");
    expect(ratingColorClass(8.9)).toBe("text-emerald-500");
  });

  it("returns lime-600 for 7–7.9", () => {
    expect(ratingColorClass(7)).toBe("text-lime-600");
    expect(ratingColorClass(7.5)).toBe("text-lime-600");
  });

  it("returns amber-600 for 6–6.9", () => {
    expect(ratingColorClass(6)).toBe("text-amber-600");
  });

  it("returns orange-600 for 5–5.9", () => {
    expect(ratingColorClass(5)).toBe("text-orange-600");
  });

  it("returns red-600 for below 5", () => {
    expect(ratingColorClass(4.9)).toBe("text-red-600");
    expect(ratingColorClass(0)).toBe("text-red-600");
  });
});

describe("lastVisitedColorClass", () => {
  const NOW = new Date("2025-06-01").getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns stone-400 for null", () => {
    expect(lastVisitedColorClass(null)).toBe("text-stone-400");
  });

  it("returns stone-400 for undefined", () => {
    expect(lastVisitedColorClass(undefined)).toBe("text-stone-400");
  });

  it("returns emerald-600 for a visit less than 1 year ago", () => {
    expect(lastVisitedColorClass("2025-01-01")).toBe("text-emerald-600");
  });

  it("returns amber-600 for a visit 1–3 years ago", () => {
    expect(lastVisitedColorClass("2023-06-01")).toBe("text-amber-600");
  });

  it("returns red-600 for a visit more than 3 years ago", () => {
    expect(lastVisitedColorClass("2020-01-01")).toBe("text-red-600");
  });
});

describe("constants and normalization helpers", () => {
  it("defines exact Place Types, Sound Levels, and updated CUISINES", () => {
    expect([...PLACE_TYPES]).toEqual(["Restaurant", "Cafe", "Bar", "Dessert"]);
    expect([...SOUND_LEVELS]).toEqual(["Quiet", "Moderate", "Lively", "Loud"]);
    expect(CUISINES).toContain("Pastries");
    expect(CUISINES).not.toContain("Cafe");
  });

  it("normalizes canonical and legacy place type names", () => {
    expect(normalizePlaceType("Food")).toBe("Restaurant");
    expect(normalizePlaceType("Restaurant")).toBe("Restaurant");
    expect(normalizePlaceType("Drink")).toBe("Bar");
    expect(normalizePlaceType("Bar")).toBe("Bar");
    expect(normalizePlaceType("Cafe")).toBe("Cafe");
    expect(normalizePlaceType("Café")).toBe("Cafe");
    expect(normalizePlaceType("Dessert")).toBe("Dessert");
    expect(normalizePlaceType("Unknown")).toBeNull();
    expect(normalizePlaceType("")).toBeNull();
  });

  it("deduplicates and preserves order in normalizePlaceTypes", () => {
    expect(normalizePlaceTypes(["Food", "Restaurant", "Drink", "Cafe", "Invalid"])).toEqual([
      "Restaurant",
      "Bar",
      "Cafe",
    ]);
  });

  it("resolves getPlaceTypes from place_types with legacy category fallback", () => {
    expect(getPlaceTypes({ place_types: ["Cafe", "Dessert"], category: "Cafe" })).toEqual([
      "Cafe",
      "Dessert",
    ]);
    expect(getPlaceTypes({ place_types: null, category: "Food" })).toEqual(["Restaurant"]);
    expect(getPlaceTypes({ place_types: [], category: "Drink" })).toEqual(["Bar"]);
    expect(getPlaceTypes({ category: "Dessert" })).toEqual(["Dessert"]);
    expect(getPlaceTypes({ category: "Cafe" })).toEqual(["Cafe"]);
    expect(getPlaceTypes({ category: "" })).toEqual(["Restaurant"]);
  });

  it("normalizes sound levels case-insensitively", () => {
    expect(normalizeSoundLevel("quiet")).toBe("Quiet");
    expect(normalizeSoundLevel("Moderate")).toBe("Moderate");
    expect(normalizeSoundLevel("LIVELY")).toBe("Lively");
    expect(normalizeSoundLevel("Loud")).toBe("Loud");
    expect(normalizeSoundLevel("Deafening")).toBeNull();
    expect(normalizeSoundLevel(null)).toBeNull();
  });

  it("enforces cuisine requirement for Restaurant/Dessert and makes it optional for pure Cafe/Bar", () => {
    expect(requiresCuisine(["Restaurant"])).toBe(true);
    expect(requiresCuisine(["Dessert"])).toBe(true);
    expect(requiresCuisine(["Cafe", "Dessert"])).toBe(true);
    expect(requiresCuisine(["Restaurant", "Bar"])).toBe(true);
    expect(requiresCuisine(["Cafe"])).toBe(false);
    expect(requiresCuisine(["Bar"])).toBe(false);
    expect(requiresCuisine(["Cafe", "Bar"])).toBe(false);
  });
});

describe("4-mode lens scoring (computeLensScore, computeOverallForPlaceTypes, computeOverall)", () => {
  it("matches the shared LENS_WEIGHTS contract exactly", () => {
    expect(LENS_WEIGHTS).toEqual({
      Restaurant: { food: 8.0, vegan_options: 0.5, ambiance: 0.2, value: 0.1, service: 0.1 },
      Cafe: {
        drinks: 3.8,
        ambiance: 3.0,
        dessert: 1.8,
        food: 1.4,
        vegan_options: 0.5,
        value: 0.25,
        service: 0.25,
      },
      Bar: { drinks: 4.5, ambiance: 3.8, service: 0.5, value: 0.4, vegan_options: 0.3 },
      Dessert: { dessert: 8.0, ambiance: 0.5, vegan_options: 0.5, value: 0.1, service: 0.1 },
    });
  });

  it("computes exact weighted lens scores for Restaurant, Cafe, Bar, and Dessert", () => {
    // Restaurant: (9*8 + 6*0.5 + 8*0.2 + 8*0.1 + 7*0.1) / 8.9 = 78.1 / 8.9 = 8.78
    expect(
      computeLensScore("Restaurant", {
        food: 9,
        value: 8,
        service: 7,
        ambiance: 8,
        vegan_options: 6,
      }),
    ).toBe(8.78);

    // Cafe with optional consumables skipped (only drinks + ambiance rated):
    // (9*3.8 + 8*3.0) / (3.8 + 3.0) = 58.2 / 6.8 = 8.56
    expect(
      computeLensScore("Cafe", {
        drinks: 9,
        ambiance: 8,
      }),
    ).toBe(8.56);

    // Cafe with all 7 dimensions rated:
    // (9*3.8 + 8.5*3.0 + 9.5*1.8 + 7.5*1.4 + 8*0.5 + 7*0.25 + 8*0.25) / 11.0
    // = (34.2 + 25.5 + 17.1 + 10.5 + 4.0 + 1.75 + 2.0) / 11.0 = 95.05 / 11.0 = 8.64
    expect(
      computeLensScore("Cafe", {
        drinks: 9,
        ambiance: 8.5,
        dessert: 9.5,
        food: 7.5,
        vegan_options: 8,
        value: 7,
        service: 8,
      }),
    ).toBe(8.64);

    // Bar ignores food and dessert weights:
    // (9*4.5 + 8*3.8 + 7*0.5 + 6*0.4 + 5*0.3) / 9.5 = (40.5 + 30.4 + 3.5 + 2.4 + 1.5) / 9.5 = 78.3 / 9.5 = 8.24
    expect(
      computeLensScore("Bar", {
        food: 2,
        drinks: 9,
        dessert: 2,
        ambiance: 8,
        service: 7,
        value: 6,
        vegan_options: 5,
      }),
    ).toBe(8.24);

    // Dessert:
    // (9.5*8.0 + 8*0.5 + 7*0.5 + 6*0.1 + 7*0.1) / 9.2 = (76 + 4 + 3.5 + 0.6 + 0.7) / 9.2 = 84.8 / 9.2 = 9.22
    expect(
      computeLensScore("Dessert", {
        dessert: 9.5,
        ambiance: 8,
        vegan_options: 7,
        value: 6,
        service: 7,
      }),
    ).toBe(9.22);
  });

  it("falls back to simple mean of rated scores when none of the lens keys are rated", () => {
    // Restaurant lens has 0 weight on drinks and dessert; fallback = (9 + 7) / 2 = 8.0
    expect(computeLensScore("Restaurant", { drinks: 9, dessert: 7 })).toBe(8);
    // Dessert lens has 0 weight on food and drinks; fallback = (8.5 + 6.5) / 2 = 7.5
    expect(computeLensScore("Dessert", { food: 8.5, drinks: 6.5 })).toBe(7.5);
  });

  it("returns null when no ratings are supplied or lens is unknown", () => {
    expect(computeLensScore("Restaurant", {})).toBeNull();
    expect(
      computeLensScore("Cafe", {
        food: null,
        drinks: null,
        dessert: null,
        ambiance: null,
        vegan_options: null,
        value: null,
        service: null,
      }),
    ).toBeNull();
    expect(computeLensScore("Unknown", { food: 9 })).toBeNull();
  });

  it("picks the highest non-null lens score across multiple place types", () => {
    const scores = { drinks: 8.5, dessert: 9.5, ambiance: 8.0 };
    // Cafe = (8.5*3.8 + 8.0*3.0 + 9.5*1.8) / 8.6 = 73.4 / 8.6 = 8.53
    // Dessert = (9.5*8.0 + 8.0*0.5) / 8.5 = 80.0 / 8.5 = 9.41
    expect(computeLensScore("Cafe", scores)).toBe(8.53);
    expect(computeLensScore("Dessert", scores)).toBe(9.41);
    expect(computeOverallForPlaceTypes(["Cafe", "Dessert"], scores)).toBe(9.41);
    expect(computeOverallForPlaceTypes([], scores)).toBeNull();
  });

  it("keeps legacy computeOverall working via normalizePlaceType", () => {
    const fullScores = { food: 9, value: 8, service: 7, ambiance: 8, vegan_options: 6 };
    expect(computeOverall("Unknown", fullScores)).toBeNull();
    expect(computeOverall("Food", fullScores)).toBe(8.78);
    expect(computeOverall("Drink", { ...fullScores, drinks: 9 })).toBe(
      computeLensScore("Bar", { ...fullScores, drinks: 9 }),
    );
    expect(computeOverall("Dessert", { ...fullScores, dessert: 9.5 })).toBe(
      computeLensScore("Dessert", { ...fullScores, dessert: 9.5 }),
    );
    // Boundary scores
    expect(
      computeOverall("Food", {
        food: 10,
        value: 10,
        service: 10,
        ambiance: 10,
        vegan_options: 10,
      }),
    ).toBe(10);
    expect(
      computeOverall("Food", {
        food: 0,
        value: 0,
        service: 0,
        ambiance: 0,
        vegan_options: 0,
      }),
    ).toBe(0);
  });
});
