"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { PLACE_TYPES, type PlaceType, type Restaurant } from "@/lib/types";
import {
  computeLensScore,
  fmt,
  getPlaceTypes,
  ratingColorClass,
  requiresCuisine,
} from "@/lib/utils";
import {
  isRatedRestaurant,
  pickRandom,
  suggestPersonalRestaurants,
} from "@/lib/restaurants-query";

type Step = "city" | "placeType" | "cuisine" | "results";

const MAX_OPTIONS = 3;
const MAX_RESULTS = 4;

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

type PlacesSuggestion = {
  place_id: string;
  name: string;
  rating: number;
  user_rating_count: number;
  lat: number | null;
  lng: number | null;
  maps_url: string;
};

export default function SuggestionsQuiz({ restaurants }: { restaurants: Restaurant[] }) {
  const [step, setStep] = useState<Step>("city");
  const [city, setCity] = useState<string | null>(null);
  const [placeType, setPlaceType] = useState<PlaceType | null>(null);
  const [cuisine, setCuisine] = useState<string | null>(null);
  const [cuisineShuffle, setCuisineShuffle] = useState(0);

  const ratedRestaurants = useMemo(
    () => restaurants.filter(isRatedRestaurant),
    [restaurants],
  );

  const allCities = useMemo(() => {
    return Array.from(new Set(ratedRestaurants.map((r) => r.city))).sort();
  }, [ratedRestaurants]);

  const placeTypesAvailable = useMemo(() => {
    if (!city) return [];
    const set = new Set<PlaceType>();
    for (const r of ratedRestaurants) {
      if (r.city !== city) continue;
      for (const pt of getPlaceTypes(r)) set.add(pt);
    }
    return PLACE_TYPES.filter((pt) => set.has(pt));
  }, [ratedRestaurants, city]);

  const cuisinesInCity = useMemo(() => {
    if (!city || !placeType) return [];
    return Array.from(
      new Set(
        ratedRestaurants
          .filter((r) => r.city === city && getPlaceTypes(r).includes(placeType))
          .flatMap((r) => r.cuisines),
      ),
    ).sort();
  }, [ratedRestaurants, city, placeType]);

  const cuisineOptions = useMemo(
    () => pickRandom(cuisinesInCity, MAX_OPTIONS, cuisineShuffle),
    [cuisinesInCity, cuisineShuffle],
  );

  const cuisineStepSkipped = Boolean(placeType && cuisinesInCity.length === 0);

  const results = useMemo(() => {
    if (!city || !placeType) return [];
    return suggestPersonalRestaurants(restaurants, {
      city,
      placeType,
      cuisine: cuisine ?? undefined,
      mode: "rated",
      maxResults: MAX_RESULTS,
    });
  }, [restaurants, city, placeType, cuisine]);

  function reset() {
    setStep("city");
    setCity(null);
    setPlaceType(null);
    setCuisine(null);
  }

  function back() {
    if (step === "placeType") {
      setPlaceType(null);
      setStep("city");
    } else if (step === "cuisine") {
      setCuisine(null);
      setStep("placeType");
    } else if (step === "results") {
      if (cuisineStepSkipped) {
        setCuisine(null);
        setStep("placeType");
      } else {
        setStep("cuisine");
      }
    }
  }

  function jumpTo(target: Step) {
    if (target === "city") {
      setPlaceType(null);
      setCuisine(null);
      setStep("city");
    } else if (target === "placeType" && city) {
      setCuisine(null);
      setStep("placeType");
    } else if (target === "cuisine" && city && placeType && !cuisineStepSkipped) {
      setStep("cuisine");
    }
  }

  function handlePickPlaceType(picked: PlaceType) {
    setPlaceType(picked);
    setCuisine(null);
    setCuisineShuffle(0);
    const matchingCuisines = Array.from(
      new Set(
        ratedRestaurants
          .filter((r) => r.city === city && getPlaceTypes(r).includes(picked))
          .flatMap((r) => r.cuisines),
      ),
    );
    if (matchingCuisines.length === 0) {
      setStep("results");
    } else {
      setStep("cuisine");
    }
  }

  return (
    <div className="rounded-lg border border-stone-200 dark:border-stone-800 p-6">
      <Stepper
        current={step}
        showCuisine={!cuisineStepSkipped}
        completed={{
          city: city !== null,
          placeType: placeType !== null,
          cuisine: cuisine !== null || step === "results",
        }}
        onJump={jumpTo}
      />

      {step === "city" && (
        <CityPicker
          cities={allCities}
          onPick={(c) => {
            setCity(c);
            setCuisineShuffle(0);
            setStep("placeType");
          }}
        />
      )}

      {step === "placeType" && (
        <>
          {placeTypesAvailable.length === 0 ? (
            <NoMatch onBack={back} onReset={reset} />
          ) : (
            <Question
              title="Restaurant, cafe, bar, or dessert?"
              options={placeTypesAvailable}
              columns={placeTypesAvailable.length === 4 ? 4 : 3}
              onPick={(pt) => handlePickPlaceType(pt as PlaceType)}
              onBack={back}
            />
          )}
        </>
      )}

      {step === "cuisine" && placeType && (
        <Question
          title="What cuisine are you feeling?"
          subtitle={
            cuisinesInCity.length > MAX_OPTIONS
              ? `${placeType} cuisines I've rated in ${city}.`
              : `All ${placeType.toLowerCase()} cuisines I've rated in ${city}.`
          }
          options={cuisineOptions}
          onPick={(c) => {
            setCuisine(c);
            setStep("results");
          }}
          onReshuffle={
            cuisinesInCity.length > MAX_OPTIONS
              ? () => setCuisineShuffle((s) => s + 1)
              : undefined
          }
          skipLabel={
            !requiresCuisine([placeType])
              ? `Any ${placeType.toLowerCase()} (include spots without a cuisine)`
              : undefined
          }
          onSkip={
            !requiresCuisine([placeType])
              ? () => {
                  setCuisine(null);
                  setStep("results");
                }
              : undefined
          }
          onBack={back}
        />
      )}

      {step === "results" && city && placeType && (
        <Results
          restaurants={results}
          city={city}
          cuisine={cuisine}
          placeType={placeType}
          onBack={back}
          onReset={reset}
        />
      )}
    </div>
  );
}

function Results({
  restaurants,
  city,
  cuisine,
  placeType,
  onBack,
  onReset,
}: {
  restaurants: Restaurant[];
  city: string;
  cuisine: string | null;
  placeType: PlaceType;
  onBack: () => void;
  onReset: () => void;
}) {
  const [includeUntried, setIncludeUntried] = useState(false);
  const [untried, setUntried] = useState<PlacesSuggestion[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onToggle(next: boolean) {
    setIncludeUntried(next);
    if (next && untried === null && !loading) {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/restaurants/places-suggest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            city,
            cuisine: cuisine ?? "",
            placeType,
            category: placeType,
          }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Request failed (${res.status})`);
        }
        const data = (await res.json()) as { results: PlacesSuggestion[] };
        setUntried(data.results);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load suggestions");
      } finally {
        setLoading(false);
      }
    }
  }

  if (restaurants.length === 0 && !includeUntried) {
    return <NoMatch onBack={onBack} onReset={onReset} />;
  }

  const headingParts = [placeType, cuisine, city].filter(Boolean);

  return (
    <div>
      <h2 className="text-xl font-semibold">{headingParts.join(" · ")}</h2>
      <p className="text-sm text-stone-500 mt-1">
        {restaurants.length} {restaurants.length === 1 ? "pick" : "picks"} ranked by{" "}
        {placeType} score.
      </p>

      <label className="mt-4 flex items-center gap-2 text-sm cursor-pointer select-none">
        <input
          type="checkbox"
          checked={includeUntried}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-4 w-4"
        />
        <span>Include places you haven&apos;t tried (vegan-friendly)</span>
      </label>

      {restaurants.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-stone-500">
            My picks
          </h3>
          <ul className="mt-3 space-y-3">
            {restaurants.map((r) => {
              const lensScore = computeLensScore(placeType, r) ?? r.overall;
              const types = getPlaceTypes(r);
              return (
                <li
                  key={r.id}
                  className="rounded-lg border border-stone-200 dark:border-stone-800 p-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-semibold flex items-center gap-2 flex-wrap">
                        <Link href={`/restaurant/${r.id}`} className="hover:underline">
                          {r.name}
                        </Link>
                        {(r.place_id || (r.lat && r.lng)) && (
                          <a
                            href={
                              r.place_id
                                ? `https://www.google.com/maps/place/?q=place_id:${r.place_id}`
                                : `https://www.google.com/maps?q=${r.lat},${r.lng}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-normal text-stone-400 hover:underline"
                          >
                            Maps ↗
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        {types.map((pt) => (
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
                    </div>
                    <div
                      className={`text-sm font-mono font-semibold tabular-nums ${ratingColorClass(lensScore)}`}
                    >
                      {fmt(lensScore, 2)}
                    </div>
                  </div>
                  {r.note && (
                    <p className="text-sm text-stone-600 dark:text-stone-400 mt-2">
                      {r.note}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {includeUntried && (
        <>
          <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-stone-500">
            New to try
          </h3>
          {loading && (
            <p className="mt-3 text-sm text-stone-500">Searching Google Places…</p>
          )}
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          {!loading && !error && untried && untried.length === 0 && (
            <p className="mt-3 text-sm text-stone-500">
              No untried vegan-friendly places matched. Try a different combo.
            </p>
          )}
          {!loading && !error && untried && untried.length > 0 && (
            <ul className="mt-3 space-y-3">
              {untried.map((p) => (
                <li
                  key={p.place_id}
                  className="rounded-lg border-2 border-dashed border-stone-300 dark:border-stone-700 p-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-semibold">
                        <a
                          href={p.maps_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                        >
                          {p.name}
                        </a>
                      </div>
                      <div className="mt-1 inline-block rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5">
                        Untried · Vegan-friendly
                      </div>
                    </div>
                    <div className="text-sm font-mono tabular-nums text-right">
                      <div>{p.rating.toFixed(1)} ★</div>
                      <div className="text-xs text-stone-500">
                        {p.user_rating_count.toLocaleString()} reviews
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="flex gap-3 mt-6 text-sm">
        <button onClick={onBack} className="text-stone-500 hover:underline">
          ← Back
        </button>
        <button onClick={onReset} className="text-stone-500 hover:underline">
          Start over
        </button>
      </div>
    </div>
  );
}

function CityPicker({
  cities,
  onPick,
}: {
  cities: string[];
  onPick: (city: string) => void;
}) {
  const [selected, setSelected] = useState("");
  return (
    <div>
      <h2 className="text-xl font-semibold">Where are you?</h2>
      <p className="text-sm text-stone-500 mt-1">Pick a city to start.</p>

      <div className="mt-5 flex flex-col sm:flex-row gap-3">
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="flex-1 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-950 px-3 py-2.5"
        >
          <option value="">Select a city…</option>
          {cities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <button
          disabled={!selected}
          onClick={() => onPick(selected)}
          className="rounded-lg bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 px-5 py-2.5 font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 transition"
        >
          Continue
        </button>
      </div>
    </div>
  );
}

function Stepper({
  current,
  showCuisine,
  completed,
  onJump,
}: {
  current: Step;
  showCuisine: boolean;
  completed: { city: boolean; placeType: boolean; cuisine: boolean };
  onJump: (step: Step) => void;
}) {
  const steps: { key: Step; label: string }[] = [
    { key: "city", label: "City" },
    { key: "placeType", label: "Type" },
    ...(showCuisine ? [{ key: "cuisine" as const, label: "Cuisine" }] : []),
    { key: "results", label: "Picks" },
  ];
  const idx = steps.findIndex((s) => s.key === current);

  function canJump(key: Step): boolean {
    if (key === current) return false;
    if (key === "results") return false;
    if (key === "city") return true;
    if (key === "placeType") return completed.city;
    if (key === "cuisine") return completed.city && completed.placeType && showCuisine;
    return false;
  }

  return (
    <div className="flex items-center gap-2 text-xs text-stone-500 mb-6">
      {steps.map((s, i) => {
        const active = i <= idx;
        const jumpable = canJump(s.key);
        const labelClass = active
          ? "font-semibold text-stone-900 dark:text-stone-100"
          : "";
        return (
          <span key={s.key} className="flex items-center gap-2">
            {jumpable ? (
              <button
                onClick={() => onJump(s.key)}
                className={`${labelClass} hover:underline`}
              >
                {s.label}
              </button>
            ) : (
              <span className={labelClass}>{s.label}</span>
            )}
            {i < steps.length - 1 && <span>›</span>}
          </span>
        );
      })}
    </div>
  );
}

function Question({
  title,
  subtitle,
  options,
  columns = 3,
  onPick,
  onReshuffle,
  skipLabel,
  onSkip,
  onBack,
}: {
  title: string;
  subtitle?: string;
  options: string[];
  columns?: 3 | 4;
  onPick: (value: string) => void;
  onReshuffle?: () => void;
  skipLabel?: string;
  onSkip?: () => void;
  onBack?: () => void;
}) {
  return (
    <div>
      <h2 className="text-xl font-semibold">{title}</h2>
      {subtitle && <p className="text-sm text-stone-500 mt-1">{subtitle}</p>}

      <div
        className={`grid grid-cols-1 ${
          columns === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"
        } gap-3 mt-5`}
      >
        {options.map((opt) => (
          <button
            key={opt}
            onClick={() => onPick(opt)}
            className="rounded-lg border border-stone-200 dark:border-stone-800 px-4 py-6 text-center font-medium hover:bg-stone-50 dark:hover:bg-stone-900 transition"
          >
            {opt}
          </button>
        ))}
      </div>

      {onSkip && skipLabel && (
        <button
          type="button"
          onClick={onSkip}
          className="mt-3 w-full rounded-lg border border-dashed border-stone-300 dark:border-stone-700 px-4 py-3 text-sm text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-stone-900 transition"
        >
          {skipLabel}
        </button>
      )}

      <div className="flex gap-3 mt-6 text-sm">
        {onBack && (
          <button onClick={onBack} className="text-stone-500 hover:underline">
            ← Back
          </button>
        )}
        {onReshuffle && (
          <button onClick={onReshuffle} className="text-stone-500 hover:underline">
            ↻ Reshuffle
          </button>
        )}
      </div>
    </div>
  );
}

function NoMatch({ onBack, onReset }: { onBack: () => void; onReset: () => void }) {
  return (
    <div>
      <h2 className="text-xl font-semibold">No matches</h2>
      <p className="text-sm text-stone-500 mt-1">
        I haven&apos;t rated anything in that combination. Try different choices.
      </p>
      <div className="flex gap-3 mt-5 text-sm">
        <button onClick={onBack} className="text-stone-500 hover:underline">
          ← Back
        </button>
        <button onClick={onReset} className="text-stone-500 hover:underline">
          Start over
        </button>
      </div>
    </div>
  );
}
