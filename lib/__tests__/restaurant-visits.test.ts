import { describe, it, expect } from "vitest";
import { weightedMeanRatings, VISIT_HALF_LIFE_DAYS } from "@/lib/restaurant-visits";
import { computeOverallForPlaceTypes } from "@/lib/utils";

describe("weightedMeanRatings (7 dimensions + 4-mode lens overall)", () => {
  const NOW = new Date("2026-06-30T00:00:00");

  it("returns all nulls for an empty visits list", () => {
    expect(weightedMeanRatings([], ["Cafe"], VISIT_HALF_LIFE_DAYS, NOW)).toEqual({
      food: null,
      drinks: null,
      dessert: null,
      value: null,
      service: null,
      ambiance: null,
      vegan_options: null,
      overall: null,
    });
  });

  it("applies 180-day half-life recency decay across all 7 dimensions", () => {
    // Visit A: today (weight = 1.0)
    // Visit B: 180 days ago (weight = 0.5)
    // Weighted mean = (1.0 * A + 0.5 * B) / 1.5
    const daysAgo180 = new Date(NOW.getTime() - 180 * 86400000).toISOString().slice(0, 10);
    const today = NOW.toISOString().slice(0, 10);

    const agg = weightedMeanRatings(
      [
        {
          visited_on: today,
          food: 9,
          drinks: 9,
          dessert: 9,
          ambiance: 9,
          vegan_options: 9,
          value: 9,
          service: 9,
        },
        {
          visited_on: daysAgo180,
          food: 6,
          drinks: 6,
          dessert: 6,
          ambiance: 6,
          vegan_options: 6,
          value: 6,
          service: 6,
        },
      ],
      ["Cafe"],
      VISIT_HALF_LIFE_DAYS,
      NOW,
    );

    // (9 * 1.0 + 6 * 0.5) / 1.5 = 12 / 1.5 = 8.0
    expect(agg.food).toBe(8);
    expect(agg.drinks).toBe(8);
    expect(agg.dessert).toBe(8);
    expect(agg.ambiance).toBe(8);
    expect(agg.vegan_options).toBe(8);
    expect(agg.value).toBe(8);
    expect(agg.service).toBe(8);
    expect(agg.overall).toBe(8);
  });

  it("skips null dimensions independently per visit and recomputes overall via highest lens", () => {
    const agg = weightedMeanRatings(
      [
        {
          visited_on: "2026-06-30",
          food: null,
          drinks: 8.4,
          dessert: null,
          ambiance: 8.0,
          vegan_options: null,
          value: 7.5,
          service: 8.0,
        },
        {
          visited_on: "2026-06-30",
          food: null,
          drinks: 8.8,
          dessert: 9.6,
          ambiance: 8.0,
          vegan_options: null,
          value: null,
          service: null,
        },
      ],
      ["Cafe", "Dessert"],
      VISIT_HALF_LIFE_DAYS,
      NOW,
    );

    expect(agg.food).toBeNull();
    expect(agg.drinks).toBe(8.6);
    expect(agg.dessert).toBe(9.6);
    expect(agg.ambiance).toBe(8.0);
    expect(agg.value).toBe(7.5);
    expect(agg.service).toBe(8.0);
    expect(agg.vegan_options).toBeNull();
    expect(agg.overall).toBe(computeOverallForPlaceTypes(["Cafe", "Dessert"], agg));
  });

  it("accepts a legacy single category string for backwards compatibility", () => {
    const agg = weightedMeanRatings(
      [
        {
          visited_on: "2026-06-30",
          food: 9,
          value: 8,
          service: 7,
          ambiance: 8,
          vegan_options: 6,
        },
      ],
      "Food",
      VISIT_HALF_LIFE_DAYS,
      NOW,
    );
    expect(agg.overall).toBe(8.78);
  });
});
