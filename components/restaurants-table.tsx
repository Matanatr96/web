"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import {
  PLACE_TYPES,
  SOUND_LEVELS,
  type PlaceType,
  type Restaurant,
  type SoundLevel,
} from "@/lib/types";
import {
  LENS_WEIGHTS,
  computeLensScore,
  computeOverallForPlaceTypes,
  fmt,
  getPlaceTypes,
  lastVisitedColorClass,
  ratingColorClass,
  slugify,
} from "@/lib/utils";
import { isRatedRestaurant } from "@/lib/restaurants-query";

type LensTab = "All" | PlaceType;
type StatusFilter = "all" | "rated" | "want_to_go";

type SortKey =
  | "name"
  | "city"
  | "cuisines"
  | "score"
  | "food"
  | "drinks"
  | "dessert"
  | "ambiance"
  | "vegan_options"
  | "value"
  | "service"
  | "visit_count"
  | "last_visited";

type SortDir = "asc" | "desc";

type Props = {
  restaurants: Restaurant[];
  /** Optionally pre-filter to a single city or cuisine (used on /city/[city] etc). */
  fixedFilter?: { field: "city" | "cuisine" | "category"; value: string };
  /** Default status filter (defaults to "all" unless caller specifies "rated"). */
  defaultStatus?: StatusFilter;
};

const PLACE_TYPE_BADGE: Record<PlaceType, string> = {
  Restaurant:
    "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800",
  Cafe:
    "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800",
  Bar:
    "bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/50 dark:text-violet-200 dark:border-violet-800",
  Dessert:
    "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800",
};

const LENS_TABS: readonly LensTab[] = ["All", ...PLACE_TYPES] as const;

const NUMERIC_SORT_KEYS: readonly SortKey[] = [
  "score",
  "food",
  "drinks",
  "dessert",
  "ambiance",
  "vegan_options",
  "value",
  "service",
  "visit_count",
  "last_visited",
];

function getActiveScore(r: Restaurant, lens: LensTab): number | null {
  if (!isRatedRestaurant(r)) return null;
  if (lens === "All") {
    return computeOverallForPlaceTypes(getPlaceTypes(r), r) ?? r.overall;
  }
  return computeLensScore(lens, r) ?? r.overall;
}

export default function RestaurantsTable({
  restaurants,
  fixedFilter,
  defaultStatus = "all",
}: Props) {
  const [lens, setLens] = useState<LensTab>("All");
  const [search, setSearch] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [cuisineFilter, setCuisineFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(defaultStatus);
  const [soundFilter, setSoundFilter] = useState<SoundLevel | "">("");
  const [selectedVibeTags, setSelectedVibeTags] = useState<Set<string>>(() => new Set());
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const hasWantToGo = useMemo(
    () => restaurants.some((r) => !isRatedRestaurant(r)),
    [restaurants],
  );

  // Base list after status filter (used for lens tab counts).
  const statusFiltered = useMemo(() => {
    if (statusFilter === "rated") return restaurants.filter(isRatedRestaurant);
    if (statusFilter === "want_to_go") return restaurants.filter((r) => !isRatedRestaurant(r));
    return restaurants;
  }, [restaurants, statusFilter]);

  const lensCounts = useMemo(() => {
    const counts: Record<LensTab, number> = {
      All: statusFiltered.length,
      Restaurant: 0,
      Cafe: 0,
      Bar: 0,
      Dessert: 0,
    };
    for (const r of statusFiltered) {
      for (const pt of getPlaceTypes(r)) {
        counts[pt] += 1;
      }
    }
    return counts;
  }, [statusFiltered]);

  const cities = useMemo(
    () => Array.from(new Set(restaurants.map((r) => r.city))).sort(),
    [restaurants],
  );
  const cuisines = useMemo(
    () => Array.from(new Set(restaurants.flatMap((r) => r.cuisines))).sort(),
    [restaurants],
  );
  const availableVibeTags = useMemo(
    () => Array.from(new Set(restaurants.flatMap((r) => r.vibe_tags ?? []))).sort(),
    [restaurants],
  );
  const hasAnySoundLevel = useMemo(
    () => restaurants.some((r) => r.sound_level !== null),
    [restaurants],
  );

  const toggleVibeTag = (tag: string) => {
    setSelectedVibeTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  };

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = statusFiltered
      .filter((r) => {
        const types = getPlaceTypes(r);
        if (lens !== "All" && !types.includes(lens)) return false;
        if (q) {
          const haystack = [
            r.name,
            r.city,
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
        if (cityFilter && r.city !== cityFilter) return false;
        if (cuisineFilter && !r.cuisines.includes(cuisineFilter)) return false;
        if (soundFilter && r.sound_level !== soundFilter) return false;
        if (selectedVibeTags.size > 0) {
          const tags = r.vibe_tags ?? [];
          for (const reqTag of selectedVibeTags) {
            if (!tags.includes(reqTag)) return false;
          }
        }
        return true;
      })
      .map((r) => ({
        restaurant: r,
        activeScore: getActiveScore(r, lens),
      }));

    const dir = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const ra = a.restaurant;
      const rb = b.restaurant;
      const av =
        sortKey === "score"
          ? a.activeScore
          : sortKey === "cuisines"
            ? (ra.cuisines[0] ?? "")
            : ra[sortKey];
      const bv =
        sortKey === "score"
          ? b.activeScore
          : sortKey === "cuisines"
            ? (rb.cuisines[0] ?? "")
            : rb[sortKey];
      if (av === null && bv === null) return ra.name.localeCompare(rb.name);
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "number" && typeof bv === "number") {
        if (av !== bv) return (av - bv) * dir;
        return ra.name.localeCompare(rb.name);
      }
      return String(av).localeCompare(String(bv)) * dir;
    });
    return list;
  }, [
    statusFiltered,
    lens,
    search,
    cityFilter,
    cuisineFilter,
    soundFilter,
    selectedVibeTags,
    sortKey,
    sortDir,
  ]);

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(NUMERIC_SORT_KEYS.includes(key) ? "desc" : "asc");
    }
  };

  const arrow = (key: SortKey) =>
    key === sortKey ? (sortDir === "asc" ? "↑" : "↓") : "";

  const hasActiveFilters = Boolean(
    search.trim() ||
      cityFilter ||
      cuisineFilter ||
      soundFilter ||
      selectedVibeTags.size > 0 ||
      lens !== "All" ||
      statusFilter !== defaultStatus,
  );

  const clearFilters = () => {
    setLens("All");
    setSearch("");
    setCityFilter("");
    setCuisineFilter("");
    setSoundFilter("");
    setSelectedVibeTags(new Set());
    setStatusFilter(defaultStatus);
  };

  const scoreHeaderLabel = lens === "All" ? "Overall" : `${lens} Score`;
  const activeLensWeights = lens === "All" ? null : LENS_WEIGHTS[lens];

  return (
    <div>
      {/* 4-mode lens tabs */}
      <div
        role="tablist"
        aria-label="Place type lens"
        className="flex flex-wrap gap-1.5 mb-4 border-b border-stone-200 dark:border-stone-800 pb-3"
      >
        {LENS_TABS.map((tab) => {
          const active = lens === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setLens(tab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-full border transition-colors ${
                active
                  ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                  : "border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-600 dark:text-stone-400 hover:border-stone-400 dark:hover:border-stone-600"
              }`}
            >
              <span>{tab}</span>
              <span
                className={`text-xs tabular-nums ${
                  active ? "text-stone-300 dark:text-stone-600" : "text-stone-400"
                }`}
              >
                {lensCounts[tab]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Primary filters & sort */}
      <div className="flex flex-wrap gap-3 mb-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, city, cuisine, vibe, sound, or note…"
          className="flex-1 min-w-[220px] px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
        />
        {!fixedFilter || fixedFilter.field !== "city" ? (
          <select
            aria-label="Filter by city"
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
          >
            <option value="">All cities</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : null}
        {!fixedFilter || fixedFilter.field !== "cuisine" ? (
          <select
            aria-label="Filter by cuisine"
            value={cuisineFilter}
            onChange={(e) => setCuisineFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
          >
            <option value="">All cuisines</option>
            {cuisines.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : null}
        {hasWantToGo && (
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
          >
            <option value="rated">Rated</option>
            <option value="want_to_go">Want to Go</option>
            <option value="all">All places</option>
          </select>
        )}
        <select
          aria-label="Sort by"
          value={sortKey}
          onChange={(e) => {
            const nextKey = e.target.value as SortKey;
            setSortKey(nextKey);
            setSortDir(NUMERIC_SORT_KEYS.includes(nextKey) ? "desc" : "asc");
          }}
          className="px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
        >
          <option value="score">Sort: {scoreHeaderLabel}</option>
          <option value="food">Sort: Food</option>
          <option value="drinks">Sort: Drinks</option>
          <option value="dessert">Sort: Dessert</option>
          <option value="ambiance">Sort: Vibe</option>
          <option value="vegan_options">Sort: Vegan</option>
          <option value="value">Sort: Value</option>
          <option value="service">Sort: Service</option>
          <option value="visit_count">Sort: Visits</option>
          <option value="last_visited">Sort: Last Visited</option>
          <option value="name">Sort: Name</option>
        </select>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="px-3 py-2 text-xs rounded-md border border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Contextual Sound Level & Vibe Tag filter chips */}
      {(hasAnySoundLevel || availableVibeTags.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {hasAnySoundLevel && (
            <>
              <span className="text-[11px] uppercase tracking-wide text-stone-400 mr-1">
                Sound
              </span>
              {SOUND_LEVELS.map((level) => {
                const active = soundFilter === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setSoundFilter((prev) => (prev === level ? "" : level))}
                    aria-pressed={active}
                    className={`px-2.5 py-0.5 text-xs rounded-full border transition-colors ${
                      active
                        ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                        : "border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:border-stone-400 dark:hover:border-stone-500"
                    }`}
                  >
                    {level}
                  </button>
                );
              })}
            </>
          )}
          {availableVibeTags.length > 0 && (
            <>
              <span
                className={`text-[11px] uppercase tracking-wide text-stone-400 mr-1 ${
                  hasAnySoundLevel ? "ml-2" : ""
                }`}
              >
                Vibe
              </span>
              {availableVibeTags.map((tag) => {
                const active = selectedVibeTags.has(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleVibeTag(tag)}
                    aria-pressed={active}
                    className={`px-2.5 py-0.5 text-xs rounded-full border transition-colors ${
                      active
                        ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                        : "border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:border-stone-400 dark:hover:border-stone-500"
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      <p className="text-xs text-stone-500 mb-2 tabular-nums">
        Showing {visible.length} of {statusFiltered.length}
        {lens !== "All" ? ` · ranked by ${lens} lens` : ""}
      </p>

      <div className="overflow-x-auto rounded-md border border-stone-200 dark:border-stone-800">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-stone-50 dark:bg-stone-900 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              <Th onClick={() => onSort("name")} label={`Place ${arrow("name")}`} />
              <Th onClick={() => onSort("city")} label={`City ${arrow("city")}`} />
              <Th onClick={() => onSort("cuisines")} label={`Cuisine ${arrow("cuisines")}`} />
              <Th
                onClick={() => onSort("score")}
                label={`${scoreHeaderLabel} ${arrow("score")}`}
                align="right"
                emphasized
              />
              <Th
                onClick={() => onSort("food")}
                label={`Food ${arrow("food")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.food)}
              />
              <Th
                onClick={() => onSort("drinks")}
                label={`Drinks ${arrow("drinks")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.drinks)}
              />
              <Th
                onClick={() => onSort("dessert")}
                label={`Dessert ${arrow("dessert")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.dessert)}
              />
              <Th
                onClick={() => onSort("ambiance")}
                label={`Vibe ${arrow("ambiance")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.ambiance)}
              />
              <Th
                onClick={() => onSort("vegan_options")}
                label={`Vegan ${arrow("vegan_options")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.vegan_options)}
              />
              <Th
                onClick={() => onSort("value")}
                label={`Value ${arrow("value")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.value)}
              />
              <Th
                onClick={() => onSort("service")}
                label={`Service ${arrow("service")}`}
                align="right"
                emphasized={Boolean(activeLensWeights?.service)}
              />
              <Th
                onClick={() => onSort("visit_count")}
                label={`Visits ${arrow("visit_count")}`}
                align="right"
              />
              <Th
                onClick={() => onSort("last_visited")}
                label={`Last Visited ${arrow("last_visited")}`}
                align="right"
              />
            </tr>
          </thead>
          <tbody>
            {visible.map(({ restaurant: r, activeScore }) => {
              const placeTypes = getPlaceTypes(r);
              const rated = isRatedRestaurant(r);
              const isHybrid = placeTypes.length > 1;
              const altLensScores =
                rated && isHybrid
                  ? placeTypes
                      .filter((pt) => (lens === "All" ? true : pt !== lens))
                      .map((pt) => ({ pt, score: computeLensScore(pt, r) }))
                      .filter(
                        (item): item is { pt: PlaceType; score: number } =>
                          item.score !== null,
                      )
                  : [];

              return (
                <tr
                  key={r.id}
                  className="border-t border-stone-200 dark:border-stone-800 hover:bg-stone-50 dark:hover:bg-stone-900/50 align-top"
                >
                  <td className="px-3 py-2.5 min-w-[200px]">
                    <div className="flex items-center flex-wrap gap-1.5">
                      <Link href={`/restaurant/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      {!rated && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 font-medium">
                          Want to Go
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      {placeTypes.map((pt) => (
                        <span
                          key={pt}
                          className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium leading-none ${PLACE_TYPE_BADGE[pt]}`}
                        >
                          {pt}
                        </span>
                      ))}
                      {r.sound_level && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-400 leading-none">
                          {r.sound_level}
                        </span>
                      )}
                      {(r.vibe_tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] px-1.5 py-0.5 rounded-full border border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400 leading-none"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-stone-600 dark:text-stone-400 whitespace-nowrap">
                    <Link href={`/city/${slugify(r.city)}`} className="hover:underline">
                      {r.city}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-stone-600 dark:text-stone-400">
                    {r.cuisines.length > 0 ? (
                      r.cuisines.map((c, i) => (
                        <Fragment key={c}>
                          {i > 0 && ", "}
                          <Link href={`/cuisine/${slugify(c)}`} className="hover:underline">
                            {c}
                          </Link>
                        </Fragment>
                      ))
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                    <div className={`font-semibold ${ratingColorClass(activeScore)}`}>
                      {activeScore !== null ? fmt(activeScore, 2) : "—"}
                    </div>
                    {altLensScores.length > 0 && (
                      <div className="text-[10px] text-stone-400 mt-0.5">
                        {altLensScores.map((a, i) => (
                          <Fragment key={a.pt}>
                            {i > 0 && " · "}
                            {a.pt} {fmt(a.score, 1)}
                          </Fragment>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.food)}`}>
                    {fmt(r.food)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.drinks)}`}
                  >
                    {fmt(r.drinks)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.dessert)}`}
                  >
                    {fmt(r.dessert)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.ambiance)}`}
                  >
                    {fmt(r.ambiance)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.vegan_options)}`}
                  >
                    {fmt(r.vegan_options)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.value)}`}
                  >
                    {fmt(r.value)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right tabular-nums ${ratingColorClass(r.service)}`}
                  >
                    {fmt(r.service)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-stone-600 dark:text-stone-400">
                    {r.visit_count}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right whitespace-nowrap ${lastVisitedColorClass(r.last_visited)}`}
                  >
                    {r.last_visited
                      ? new Date(r.last_visited + "T00:00:00").toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })
                      : "—"}
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 ? (
              <tr>
                <td colSpan={13} className="px-3 py-8 text-center text-stone-500">
                  No places match these filters.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Th({
  onClick,
  label,
  align = "left",
  emphasized = false,
}: {
  onClick: () => void;
  label: string;
  align?: "left" | "right";
  emphasized?: boolean;
}) {
  return (
    <th
      onClick={onClick}
      className={`px-3 py-2 cursor-pointer select-none whitespace-nowrap ${
        align === "right" ? "text-right" : "text-left"
      } ${emphasized ? "text-stone-800 dark:text-stone-200" : ""}`}
    >
      {label}
    </th>
  );
}
