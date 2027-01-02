import type { PlaceType, RatingDimension, Restaurant } from "@/lib/types";
import {
  computeLensScore,
  getPlaceTypes,
  normalizePlaceType,
  normalizeSoundLevel,
} from "@/lib/utils";

/**
 * Supabase select string for restaurants that embeds the cuisines join table.
 * Use with `.select(RESTAURANT_SELECT)` and then pass each row through
 * `mapRestaurantRow` to flatten cuisines into a `string[]` on the result.
 */
export const RESTAURANT_SELECT = "*, restaurant_cuisines(cuisine_name)";

type RawRow = Omit<
  Restaurant,
  "cuisines" | "place_types" | "drinks" | "dessert" | "sound_level" | "vibe_tags"
> & {
  place_types?: string[] | null;
  drinks?: number | null;
  dessert?: number | null;
  sound_level?: string | null;
  vibe_tags?: string[] | null;
  restaurant_cuisines?: { cuisine_name: string }[] | null;
};

export function mapRestaurantRow(row: unknown): Restaurant {
  const r = row as RawRow;
  const { restaurant_cuisines, ...rest } = r;
  const cuisines = (restaurant_cuisines ?? [])
    .map((rc) => rc.cuisine_name)
    .sort((a, b) => a.localeCompare(b));
  const place_types = getPlaceTypes({
    place_types: rest.place_types,
    category: rest.category,
  });
  const vibe_tags = Array.isArray(rest.vibe_tags)
    ? rest.vibe_tags.map((t) => String(t).trim()).filter(Boolean)
    : [];
  return {
    ...rest,
    place_types,
    drinks: rest.drinks ?? null,
    dessert: rest.dessert ?? null,
    sound_level: normalizeSoundLevel(rest.sound_level),
    vibe_tags,
    cuisines,
  };
}

const CAFE_GOOGLE_TYPES = new Set(["coffee_shop", "cafe", "tea_house"]);
const BAR_GOOGLE_TYPES = new Set(["bar", "cocktail_bar", "wine_bar", "pub", "brewery"]);
const DESSERT_GOOGLE_TYPES = new Set(["ice_cream_shop", "dessert_shop", "donut_shop"]);
const BAKERY_GOOGLE_TYPES = new Set(["bakery"]);

function normalizeGoogleTypeToken(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, "_");
}

/**
 * Suggest canonical Place Types from a Google Places primary type (display name
 * and/or raw enum).
 *
 * Mapping (shared 1:1 with iOS):
 * - `coffee_shop` / `cafe` / `tea_house` -> `["Cafe"]`
 * - `bar` / `cocktail_bar` / `wine_bar` / `pub` / `brewery` -> `["Bar"]`
 * - `ice_cream_shop` / `dessert_shop` / `donut_shop` -> `["Dessert"]`
 * - `bakery` -> `["Cafe", "Dessert"]`
 * - otherwise -> `["Restaurant"]`
 */
export function suggestPlaceTypesFromGoogleType(
  googleType: string | undefined | null,
  googleTypeRaw: string | undefined | null,
): PlaceType[] {
  const signals = [googleTypeRaw, googleType]
    .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    .map(normalizeGoogleTypeToken);

  for (const token of signals) {
    if (CAFE_GOOGLE_TYPES.has(token)) return ["Cafe"];
    if (BAR_GOOGLE_TYPES.has(token)) return ["Bar"];
    if (DESSERT_GOOGLE_TYPES.has(token)) return ["Dessert"];
    if (BAKERY_GOOGLE_TYPES.has(token)) return ["Cafe", "Dessert"];
  }
  return ["Restaurant"];
}

/**
 * Manual overrides for Google Maps place types that don't lexically match a
 * canonical cuisine but should still map to one. Keys are lowercased,
 * underscore-stripped signals (matching how `matchCuisineFromGoogleType`
 * normalizes its inputs); values are canonical cuisine names.
 *
 * Note: Cafe is now a Place Type (not a cuisine), so coffee_shop / tea_house
 * no longer alias to a "Cafe" cuisine.
 */
export const GOOGLE_TYPE_CUISINE_ALIASES: Record<string, string> = {
  "bakery": "Pastries",
  "pastry shop": "Pastries",
  "greek restaurant": "Mediterranean",
  "pakistani restaurant": "Indian",
};

/**
 * Fuzzy-match a Google Maps place type against a cuisine list. Tries both the
 * human-readable display name (e.g. "Sushi Restaurant") and the raw enum
 * (e.g. "sushi_restaurant") in this order:
 *   0 — manual alias hit from GOOGLE_TYPE_CUISINE_ALIASES (highest priority)
 *   3 — cuisine exactly equals the signal
 *   2 — cuisine appears inside the signal
 *   1 — signal appears inside the cuisine
 * The best-scoring cuisine wins; ties resolve to the first cuisine encountered.
 * Returns null when no signal produces any overlap.
 */
export function matchCuisineFromGoogleType(
  googleType: string | undefined | null,
  googleTypeRaw: string | undefined | null,
  cuisineList: string[],
): string | null {
  const signals = [
    googleType?.toLowerCase(),
    googleTypeRaw?.toLowerCase().replace(/_/g, " "),
  ].filter((s): s is string => Boolean(s));
  if (signals.length === 0) return null;

  // Manual aliases run first and short-circuit. They only apply when the
  // aliased cuisine is actually in the caller's list.
  for (const signal of signals) {
    const aliased = GOOGLE_TYPE_CUISINE_ALIASES[signal];
    if (aliased && cuisineList.includes(aliased)) return aliased;
  }

  const score = (cuisine: string, signal: string): number => {
    const c = cuisine.toLowerCase();
    if (c === signal) return 3;
    if (signal.includes(c)) return 2;
    if (c.includes(signal)) return 1;
    return 0;
  };

  let best: string | null = null;
  let bestScore = 0;
  for (const cuisine of cuisineList) {
    for (const signal of signals) {
      const s = score(cuisine, signal);
      if (s > bestScore) {
        bestScore = s;
        best = cuisine;
      }
    }
  }
  return best;
}

export type AdminStatusFilter = "" | "unrated" | "rated" | "missing_coords" | "missing_cuisine";
export type AdminSortKey = "name" | "city" | "cuisines" | "category" | "overall" | "last_visited";
export type SortDir = "asc" | "desc";

export type AdminRestaurantFilterParams = {
  query?: string;
  city?: string;
  cuisine?: string;
  category?: string;
  placeType?: string;
  status?: AdminStatusFilter;
  sortKey?: AdminSortKey;
  sortDir?: SortDir;
};

/**
 * Filter and sort restaurants for the `/admin/restaurants` management table.
 *
 * @param restaurants - Full list of restaurant records.
 * @param params - Search query, city/cuisine/category/placeType/status filters, and sort column/direction.
 * @returns Filtered and sorted array of restaurants.
 */
export function filterAdminRestaurants(
  restaurants: Restaurant[],
  params: AdminRestaurantFilterParams,
): Restaurant[] {
  const q = (params.query ?? "").trim().toLowerCase();
  const city = params.city ?? "";
  const cuisine = params.cuisine ?? "";
  const category = params.category ?? "";
  const placeType = params.placeType ?? "";
  const status = params.status ?? "";
  const sortKey = params.sortKey ?? "overall";
  const sortDir = params.sortDir ?? "desc";

  const normCategory = normalizePlaceType(category);
  const normPlaceType = normalizePlaceType(placeType);

  const list = restaurants.filter((r) => {
    const types = getPlaceTypes(r);
    if (q) {
      const haystack = [
        r.name,
        r.city,
        r.category,
        ...types,
        ...r.cuisines,
        r.sound_level,
        ...(r.vibe_tags ?? []),
        r.note,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    if (city && r.city !== city) return false;
    if (cuisine && !r.cuisines.includes(cuisine)) return false;
    if (category) {
      const matchesLegacy = r.category === category;
      const matchesType = normCategory !== null && types.includes(normCategory);
      if (!matchesLegacy && !matchesType) return false;
    }
    if (placeType) {
      if (!normPlaceType || !types.includes(normPlaceType)) return false;
    }
    if (status === "unrated" && isRatedRestaurant(r)) return false;
    if (status === "rated" && !isRatedRestaurant(r)) return false;
    if (status === "missing_coords" && r.lat !== null && r.lng !== null) return false;
    if (status === "missing_cuisine" && r.cuisines.length > 0) return false;
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  list.sort((a, b) => {
    const av = sortKey === "cuisines" ? (a.cuisines[0] ?? "") : a[sortKey];
    const bv = sortKey === "cuisines" ? (b.cuisines[0] ?? "") : b[sortKey];
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (typeof av === "number" && typeof bv === "number") {
      return (av - bv) * dir;
    }
    return String(av).localeCompare(String(bv)) * dir;
  });

  return list;
}

/**
 * Determine whether a restaurant has been rated (as opposed to an unrated
 * "Want to Go" bookmark stub where all 7 rating dimensions are null and
 * `overall` is 0).
 *
 * Returns true if ANY of the 7 rating dimensions is non-null OR
 * `(r.overall != null && r.overall > 0)`.
 */
export function isRatedRestaurant(
  r: Partial<Pick<Restaurant, RatingDimension | "overall">>,
): boolean {
  if (
    r.food != null ||
    r.drinks != null ||
    r.dessert != null ||
    r.ambiance != null ||
    r.vegan_options != null ||
    r.value != null ||
    r.service != null
  ) {
    return true;
  }
  return r.overall != null && r.overall > 0;
}

/**
 * Partition a restaurant list into rated favorites and unrated "Want to Go"
 * bookmarks.
 *
 * @param restaurants - Full list of restaurant records.
 * @returns Object containing `rated` and `wantToGo` arrays preserving input order.
 */
export function partitionRestaurants(restaurants: Restaurant[]): {
  rated: Restaurant[];
  wantToGo: Restaurant[];
} {
  const rated: Restaurant[] = [];
  const wantToGo: Restaurant[] = [];
  for (const r of restaurants) {
    if (isRatedRestaurant(r)) {
      rated.push(r);
    } else {
      wantToGo.push(r);
    }
  }
  return { rated, wantToGo };
}

/**
 * Deterministically sample up to `count` items from `items` using a numeric
 * `seed` so UI reshuffle actions produce a repeatable pseudo-random subset.
 *
 * @param items - Source array of items to sample from.
 * @param count - Maximum number of items to return.
 * @param seed - Non-negative integer shuffle seed.
 * @returns Sampled array of at most `count` items.
 */
export function pickRandom<T>(items: T[], count: number, seed: number): T[] {
  if (items.length <= count) return [...items];
  const indexed = items.map((item, i) => ({
    item,
    key: Math.sin((i + 1) * (seed + 1) * 9301) * 233280,
  }));
  indexed.sort((a, b) => a.key - b.key);
  return indexed.slice(0, count).map((x) => x.item);
}

export type SuggestPersonalOptions = {
  city?: string;
  category?: string;
  placeType?: string;
  cuisine?: string;
  vibeTag?: string;
  soundLevel?: string;
  mode?: "rated" | "want_to_go";
  maxResults?: number;
};

/**
 * Filter and rank personal restaurants for the Suggestions / Decide flow.
 * Explicitly separates rated favorites from unrated "Want to Go" bookmarks so
 * unrated 0.00 rows never leak into rated picks.
 *
 * When a `placeType` (or `category`) lens is specified, rated results are
 * ranked by that lens's dynamic score (falling back to `overall`, then name).
 */
export function suggestPersonalRestaurants(
  restaurants: Restaurant[],
  opts: SuggestPersonalOptions = {},
): Restaurant[] {
  const mode = opts.mode ?? "rated";
  const city = opts.city?.trim() ?? "";
  const category = opts.category?.trim() ?? "";
  const placeType = opts.placeType?.trim() ?? "";
  const cuisine = opts.cuisine?.trim() ?? "";
  const vibeTag = opts.vibeTag?.trim() ?? "";
  const soundLevel = opts.soundLevel?.trim() ?? "";

  const activeLens = normalizePlaceType(placeType || category);

  const filtered = restaurants.filter((r) => {
    if (mode === "rated" && !isRatedRestaurant(r)) return false;
    if (mode === "want_to_go" && isRatedRestaurant(r)) return false;
    if (city && r.city !== city) return false;
    if (placeType) {
      const norm = normalizePlaceType(placeType);
      if (!norm || !getPlaceTypes(r).includes(norm)) return false;
    } else if (category) {
      const norm = normalizePlaceType(category);
      const matchesLegacy = r.category === category;
      const matchesType = norm !== null && getPlaceTypes(r).includes(norm);
      if (!matchesLegacy && !matchesType) return false;
    }
    if (cuisine && !r.cuisines.includes(cuisine)) return false;
    if (vibeTag && !(r.vibe_tags ?? []).includes(vibeTag)) return false;
    if (soundLevel && r.sound_level !== soundLevel) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const scoreA = activeLens ? (computeLensScore(activeLens, a) ?? a.overall) : a.overall;
    const scoreB = activeLens ? (computeLensScore(activeLens, b) ?? b.overall) : b.overall;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (b.overall !== a.overall) return b.overall - a.overall;
    return a.name.localeCompare(b.name);
  });

  if (typeof opts.maxResults === "number" && opts.maxResults > 0) {
    return filtered.slice(0, opts.maxResults);
  }
  return filtered;
}

/**
 * Compute a Bayesian-weighted average rating to rank Google Places discovery
 * results by balancing star rating against review volume.
 *
 * @param rating - Observed average rating (e.g. 0.0 to 5.0).
 * @param reviewCount - Total number of user reviews `v`.
 * @param priorWeight - Prior pseudo-count weight `m` (defaults to 50).
 * @param priorMean - Prior mean rating `C` (defaults to 4.0).
 * @returns Bayesian-adjusted score.
 */
export function bayesianScore(
  rating: number,
  reviewCount: number,
  priorWeight: number = 50,
  priorMean: number = 4.0,
): number {
  const v = reviewCount;
  const m = priorWeight;
  if (v + m <= 0) return 0;
  return (v / (v + m)) * rating + (m / (v + m)) * priorMean;
}
