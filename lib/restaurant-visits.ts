import type { PlaceType, RatingDimension, RestaurantVisit } from "@/lib/types";
import { computeOverallForPlaceTypes, normalizePlaceTypes, RATING_DIMENSIONS } from "@/lib/utils";

/** Half-life for visit weighting, in days. A visit this old counts ~50% as
 *  much as a visit today; doubling the age halves it again. */
export const VISIT_HALF_LIFE_DAYS = 180;

export type AggregatedRatings = {
  food: number | null;
  drinks: number | null;
  dessert: number | null;
  value: number | null;
  service: number | null;
  ambiance: number | null;
  vegan_options: number | null;
  overall: number | null;
};

export type VisitRatingInput = Pick<RestaurantVisit, "visited_on"> &
  Partial<Pick<RestaurantVisit, RatingDimension>>;

/**
 * Recency-weighted mean of per-visit ratings across all 7 dimensions. Visits
 * get an exponential decay weight `e^(-λ · days_ago)` where `λ = ln(2) / half_life`.
 * Each dimension is averaged independently — null/undefined values on a given
 * visit are skipped (they don't contribute to that dimension's denominator).
 *
 * `overall` is recomputed from the aggregated 7-dimension means via
 * `computeOverallForPlaceTypes`. Accepts either `PlaceType[]` or a legacy
 * single category string.
 */
export function weightedMeanRatings(
  visits: VisitRatingInput[],
  placeTypesOrCategory: readonly (PlaceType | string)[] | string,
  halfLifeDays: number = VISIT_HALF_LIFE_DAYS,
  now: Date = new Date(),
): AggregatedRatings {
  const lambda = Math.log(2) / halfLifeDays;
  const sums: Record<RatingDimension, number> = {
    food: 0,
    drinks: 0,
    dessert: 0,
    value: 0,
    service: 0,
    ambiance: 0,
    vegan_options: 0,
  };
  const weights: Record<RatingDimension, number> = {
    food: 0,
    drinks: 0,
    dessert: 0,
    value: 0,
    service: 0,
    ambiance: 0,
    vegan_options: 0,
  };

  for (const v of visits) {
    const days = Math.max(
      0,
      (now.getTime() - new Date(v.visited_on + "T00:00:00").getTime()) / 86400000,
    );
    const w = Math.exp(-lambda * days);
    for (const k of RATING_DIMENSIONS) {
      const val = v[k];
      if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
        sums[k] += w * Number(val);
        weights[k] += w;
      }
    }
  }

  const out: AggregatedRatings = {
    food: weights.food > 0 ? round2(sums.food / weights.food) : null,
    drinks: weights.drinks > 0 ? round2(sums.drinks / weights.drinks) : null,
    dessert: weights.dessert > 0 ? round2(sums.dessert / weights.dessert) : null,
    value: weights.value > 0 ? round2(sums.value / weights.value) : null,
    service: weights.service > 0 ? round2(sums.service / weights.service) : null,
    ambiance: weights.ambiance > 0 ? round2(sums.ambiance / weights.ambiance) : null,
    vegan_options: weights.vegan_options > 0 ? round2(sums.vegan_options / weights.vegan_options) : null,
    overall: null,
  };

  const placeTypes =
    typeof placeTypesOrCategory === "string"
      ? normalizePlaceTypes([placeTypesOrCategory])
      : normalizePlaceTypes(placeTypesOrCategory);

  out.overall = computeOverallForPlaceTypes(placeTypes, out);
  return out;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
