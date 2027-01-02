"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { logVisit } from "@/app/admin/actions";
import type { PlaceType, RatingScores } from "@/lib/types";
import {
  computeLensScore,
  computeOverallForPlaceTypes,
  fmt,
  ratingColorClass,
} from "@/lib/utils";

type Props = {
  restaurantId: number;
  restaurantName: string;
  placeTypes?: PlaceType[];
  currentRatings: {
    food: number | null;
    drinks?: number | null;
    dessert?: number | null;
    value: number | null;
    service: number | null;
    ambiance: number | null;
    vegan_options: number | null;
  };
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

function parseRatingStr(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function initialStr(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(n);
}

export default function LogVisitButton({
  restaurantId,
  restaurantName,
  placeTypes,
  currentRatings,
}: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="text-sm hover:underline">
        Log visit
      </button>
      {open && (
        <LogVisitModal
          restaurantId={restaurantId}
          restaurantName={restaurantName}
          placeTypes={placeTypes}
          currentRatings={currentRatings}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function LogVisitModal({
  restaurantId,
  restaurantName,
  placeTypes: placeTypesProp,
  currentRatings,
  onClose,
}: Props & { onClose: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const today = new Date().toISOString().slice(0, 10);

  const activePlaceTypes: PlaceType[] =
    placeTypesProp && placeTypesProp.length > 0 ? placeTypesProp : ["Restaurant"];

  const [food, setFood] = useState(() => initialStr(currentRatings.food));
  const [drinks, setDrinks] = useState(() => initialStr(currentRatings.drinks));
  const [dessert, setDessert] = useState(() => initialStr(currentRatings.dessert));
  const [ambiance, setAmbiance] = useState(() => initialStr(currentRatings.ambiance));
  const [vegan, setVegan] = useState(() => initialStr(currentRatings.vegan_options));
  const [value, setValue] = useState(() => initialStr(currentRatings.value));
  const [service, setService] = useState(() => initialStr(currentRatings.service));

  const scores: RatingScores = useMemo(
    () => ({
      food: parseRatingStr(food),
      drinks: parseRatingStr(drinks),
      dessert: parseRatingStr(dessert),
      ambiance: parseRatingStr(ambiance),
      vegan_options: parseRatingStr(vegan),
      value: parseRatingStr(value),
      service: parseRatingStr(service),
    }),
    [food, drinks, dessert, ambiance, vegan, value, service],
  );

  const lensPreviews = useMemo(
    () =>
      activePlaceTypes.map((pt) => ({
        type: pt,
        score: computeLensScore(pt, scores),
      })),
    [activePlaceTypes, scores],
  );

  const overallPreview = useMemo(
    () => computeOverallForPlaceTypes(activePlaceTypes, scores),
    [activePlaceTypes, scores],
  );

  function onSubmit(fd: FormData) {
    setError(null);
    startTransition(async () => {
      try {
        await logVisit(restaurantId, fd);
        router.refresh();
        onClose();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to log visit.");
      }
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-stone-900 rounded-xl shadow-2xl p-6 max-w-md w-full border border-stone-200 dark:border-stone-700 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold mb-1">Log a visit</h2>
        <p className="text-sm text-stone-500 mb-3">{restaurantName}</p>

        {/* Live lens preview */}
        <div className="mb-4 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {lensPreviews.map(({ type, score }) => (
              <span
                key={type}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border ${PLACE_TYPE_BADGE[type]}`}
              >
                <span>{type}</span>
                <span className="font-semibold tabular-nums">
                  {score !== null ? fmt(score, 2) : "—"}
                </span>
              </span>
            ))}
          </div>
          <span
            className={`text-sm font-bold tabular-nums ${ratingColorClass(overallPreview)}`}
          >
            {overallPreview !== null ? fmt(overallPreview, 2) : "—"}
          </span>
        </div>

        <form action={onSubmit} className="flex flex-col gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Date</label>
            <input
              type="date"
              name="visited_on"
              defaultValue={today}
              max={today}
              className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">
              Comment <span className="text-stone-400 font-normal">(optional)</span>
            </label>
            <textarea
              name="comment"
              rows={3}
              placeholder="How was it this time?"
              className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
            />
          </div>

          <div className="space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1.5">
                What You Had <span className="font-normal normal-case text-stone-400">(optional)</span>
              </p>
              <div className="grid grid-cols-3 gap-2">
                <RatingInput name="food" label="Food" value={food} onChange={setFood} />
                <RatingInput name="drinks" label="Drinks" value={drinks} onChange={setDrinks} />
                <RatingInput name="dessert" label="Dessert" value={dessert} onChange={setDessert} />
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500 mb-1.5">
                The Spot
              </p>
              <div className="grid grid-cols-2 gap-2">
                <RatingInput name="ambiance" label="Vibe" value={ambiance} onChange={setAmbiance} />
                <RatingInput name="vegan_options" label="Vegan" value={vegan} onChange={setVegan} />
                <RatingInput name="value" label="Value" value={value} onChange={setValue} />
                <RatingInput name="service" label="Service" value={service} onChange={setService} />
              </div>
            </div>

            <p className="text-xs text-stone-500">
              Pre-filled with current weighted averages. Clear any item you didn&apos;t have this
              visit — recent visits count more.
            </p>
          </div>

          {error && (
            <div className="rounded-md border border-red-300 dark:border-red-600 bg-red-50 dark:bg-red-900/30 px-3 py-2 text-sm text-red-800 dark:text-red-200">
              {error}
            </div>
          )}

          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800"
              disabled={isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="px-4 py-2 text-sm rounded-md bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900 hover:opacity-90 disabled:opacity-50 font-medium"
            >
              {isPending ? "Saving…" : "Log visit"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RatingInput({
  name,
  label,
  value,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div>
      <label className="block text-xs text-stone-500 mb-1">{label}</label>
      <div className="relative">
        <input
          type="number"
          name={name}
          step="0.1"
          min="0"
          max="10"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="—"
          className="w-full px-2 py-1.5 pr-6 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 tabular-nums"
        />
        {value !== "" && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Clear ${label}`}
            className="absolute right-1 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 flex items-center justify-center text-xs"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
