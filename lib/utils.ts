import {
  PLACE_TYPES,
  SOUND_LEVELS,
  type PlaceType,
  type RatingDimension,
  type RatingScores,
  type Restaurant,
  type SoundLevel,
} from "@/lib/types";

export { PLACE_TYPES, SOUND_LEVELS };

export const DEFAULT_VIBE_TAGS = [
  "Study / Work",
  "Cozy",
  "Date Night",
  "Good Seating",
  "Group Hang",
] as const;

export const RATING_DIMENSIONS: readonly RatingDimension[] = [
  "food",
  "drinks",
  "dessert",
  "ambiance",
  "vegan_options",
  "value",
  "service",
] as const;

/**
 * URL-safe slug from a string. Used for city/cuisine URL segments.
 * "San Francisco" -> "san-francisco"
 */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Format a rating for display. Returns "—" for null/undefined.
 */
export function fmt(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined) return "—";
  return n.toFixed(digits);
}

/**
 * Tailwind color class based on a 0-10 rating.
 * Used to color-code cells in the ratings table.
 */
export function ratingColorClass(n: number | null | undefined): string {
  if (n === null || n === undefined) return "text-stone-400";
  if (n >= 9) return "text-emerald-600 font-semibold";
  if (n >= 8) return "text-emerald-500";
  if (n >= 7) return "text-lime-600";
  if (n >= 6) return "text-amber-600";
  if (n >= 5) return "text-orange-600";
  return "text-red-600";
}

/**
 * Tailwind color class based on how recently a restaurant was visited.
 * Accepts an ISO date string (YYYY-MM-DD) or null.
 */
export function lastVisitedColorClass(lastVisited: string | null | undefined): string {
  if (!lastVisited) return "text-stone-400";
  const ageMs = Date.now() - new Date(lastVisited + "T00:00:00").getTime();
  const ageYears = ageMs / (1000 * 60 * 60 * 24 * 365.25);
  if (ageYears < 1) return "text-emerald-600";
  if (ageYears < 3) return "text-amber-600";
  return "text-red-600";
}

/**
 * Normalize a canonical or legacy place type / category string into one of the
 * four Place Types (`Restaurant` | `Cafe` | `Bar` | `Dessert`).
 *
 * Legacy mapping:
 * - "Food" -> "Restaurant"
 * - "Drink" -> "Bar"
 * - "Dessert" -> "Dessert"
 * - "Cafe" -> "Cafe"
 */
export function normalizePlaceType(raw: string | null | undefined): PlaceType | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === "restaurant" || cleaned === "food") return "Restaurant";
  if (cleaned === "cafe" || cleaned === "café") return "Cafe";
  if (cleaned === "bar" || cleaned === "drink") return "Bar";
  if (cleaned === "dessert") return "Dessert";
  return null;
}

/**
 * Normalize an array of place type strings into a deduplicated array of valid
 * canonical `PlaceType` values, preserving input order.
 */
export function normalizePlaceTypes(raw: readonly (string | null | undefined)[] | null | undefined): PlaceType[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<PlaceType>();
  const out: PlaceType[] = [];
  for (const item of raw) {
    const norm = normalizePlaceType(item);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/**
 * Resolve the canonical `PlaceType[]` for a restaurant row, gracefully falling
 * back from `place_types` to the legacy `category` column.
 */
export function getPlaceTypes(
  r: { place_types?: readonly string[] | null; category?: string | null },
): PlaceType[] {
  const fromArray = normalizePlaceTypes(r.place_types);
  if (fromArray.length > 0) return fromArray;
  const fromCategory = normalizePlaceType(r.category);
  return fromCategory ? [fromCategory] : ["Restaurant"];
}

/**
 * Validate and normalize a sound level string to one of the four allowed
 * `SoundLevel` values, or `null` if blank/unrecognized.
 */
export function normalizeSoundLevel(raw: string | null | undefined): SoundLevel | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  for (const level of SOUND_LEVELS) {
    if (level.toLowerCase() === cleaned) return level;
  }
  return null;
}

/**
 * Whether at least one cuisine is required for the given place types.
 * Required when `placeTypes` includes `"Restaurant"` or `"Dessert"`,
 * optional when the place is purely `"Cafe"` and/or `"Bar"`.
 */
export function requiresCuisine(placeTypes: readonly string[]): boolean {
  const normalized = normalizePlaceTypes(placeTypes);
  const effective: PlaceType[] = normalized.length > 0 ? normalized : ["Restaurant"];
  return effective.some((t) => t === "Restaurant" || t === "Dessert");
}

/**
 * 4-mode lens weights shared 1:1 with the iOS app.
 * Dimensions omitted from a lens carry weight 0 (ignored by that lens).
 */
export const LENS_WEIGHTS: Record<PlaceType, Partial<Record<RatingDimension, number>>> = {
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
};

/**
 * Legacy rating weights map kept for backwards compatibility with older form
 * code and callers that still index by `"Food" | "Drink" | "Dessert"`.
 */
export const RATING_WEIGHTS: Record<string, {
  food: number;
  value: number;
  service: number;
  ambiance: number;
  vegan_options: number;
}> = {
  Food: { food: 8, value: 0.1, service: 0.1, ambiance: 0.2, vegan_options: 0.5 },
  Restaurant: { food: 8, value: 0.1, service: 0.1, ambiance: 0.2, vegan_options: 0.5 },
  Cafe: { food: 1.4, value: 0.25, service: 0.25, ambiance: 3.0, vegan_options: 0.5 },
  Drink: { food: 0, value: 0.4, service: 0.5, ambiance: 3.8, vegan_options: 0.3 },
  Bar: { food: 0, value: 0.4, service: 0.5, ambiance: 3.8, vegan_options: 0.3 },
  Dessert: { food: 0, value: 0.1, service: 0.1, ambiance: 0.5, vegan_options: 0.5 },
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compute a single lens score for the given rating dimensions.
 *
 * Weighted mean over keys with `weight > 0` and non-null finite score, rounded
 * to 2 decimals. Falls back to the simple mean of any non-null rating if none
 * of the lens's weighted dimensions were rated. Returns `null` if no ratings
 * exist or `lens` is unrecognized.
 */
export function computeLensScore(
  lens: PlaceType | string,
  scores: RatingScores,
): number | null {
  const normalizedLens = normalizePlaceType(lens);
  if (!normalizedLens) return null;

  const weights = LENS_WEIGHTS[normalizedLens];
  let weightedSum = 0;
  let totalWeight = 0;

  for (const key of RATING_DIMENSIONS) {
    const w = weights[key] ?? 0;
    const val = scores[key];
    if (w > 0 && val !== null && val !== undefined && Number.isFinite(val)) {
      weightedSum += val * w;
      totalWeight += w;
    }
  }

  if (totalWeight > 0) {
    return round2(weightedSum / totalWeight);
  }

  // Fallback to simple mean of any non-null rating if none of the lens keys are rated.
  let fallbackSum = 0;
  let fallbackCount = 0;
  for (const key of RATING_DIMENSIONS) {
    const val = scores[key];
    if (val !== null && val !== undefined && Number.isFinite(val)) {
      fallbackSum += val;
      fallbackCount += 1;
    }
  }
  if (fallbackCount > 0) {
    return round2(fallbackSum / fallbackCount);
  }

  return null;
}

/**
 * Compute the canonical overall score across one or more Place Types:
 * the highest non-null lens score across `placeTypes`.
 * Returns `null` if no valid place types or no ratings are supplied.
 */
export function computeOverallForPlaceTypes(
  placeTypes: readonly (PlaceType | string)[],
  scores: RatingScores,
): number | null {
  const normalized = normalizePlaceTypes(placeTypes);
  if (normalized.length === 0) return null;

  let best: number | null = null;
  for (const lens of normalized) {
    const s = computeLensScore(lens, scores);
    if (s !== null && (best === null || s > best)) {
      best = s;
    }
  }
  return best;
}

/**
 * Legacy-compatible helper that computes the overall score for a single
 * category or place type string by normalizing it via `normalizePlaceType`.
 */
export function computeOverall(
  category: string,
  scores: RatingScores,
): number | null {
  const lens = normalizePlaceType(category);
  if (!lens) return null;
  return computeLensScore(lens, scores);
}

/**
 * Compute lens scores for every place type attached to a restaurant.
 */
export function computeRestaurantLensScores(
  r: Pick<Restaurant, "category" | "food" | "drinks" | "dessert" | "ambiance" | "vegan_options" | "value" | "service"> & {
    place_types?: readonly string[] | null;
  },
): Partial<Record<PlaceType, number | null>> {
  const types = getPlaceTypes(r);
  const result: Partial<Record<PlaceType, number | null>> = {};
  for (const pt of types) {
    result[pt] = computeLensScore(pt, r);
  }
  return result;
}

/**
 * Predefined cuisine options for the picker.
 * Derived from existing data — add new entries as needed.
 */
export const CUISINES = [
  "American",
  "Arabic",
  "Asian",
  "Bagel",
  "Bakery",
  "Bangladeshi",
  "Bowl",
  "Breakfast",
  "Brunch",
  "Burger",
  "Burmese",
  "Chinese",
  "Donut",
  "Fast Food",
  "Ice Cream",
  "Indian",
  "Indian Street",
  "Israeli",
  "Italian",
  "Japanese",
  "Korean",
  "Latin",
  "Malaysian",
  "Mediterranean",
  "Mexican",
  "Nepalese",
  "Pastries",
  "Pho",
  "Pizza",
  "Ramen",
  "Sandwich",
  "Sushi",
  "Szechuan",
  "Taco",
  "Taiwanese",
  "Thai",
  "Tulum",
  "Venezuelan",
  "Vietnamese",
  "Wings",
];
