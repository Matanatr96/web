"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import {
  PLACE_TYPES,
  SOUND_LEVELS,
  type PlaceType,
  type RatingDimension,
  type RatingScores,
  type Restaurant,
  type SoundLevel,
} from "@/lib/types";
import {
  CUISINES,
  DEFAULT_VIBE_TAGS,
  LENS_WEIGHTS,
  computeLensScore,
  computeOverallForPlaceTypes,
  fmt,
  getPlaceTypes,
  normalizeSoundLevel,
  ratingColorClass,
  requiresCuisine,
} from "@/lib/utils";
import {
  matchCuisineFromGoogleType,
  suggestPlaceTypesFromGoogleType,
} from "@/lib/restaurants-query";
import { compressPhotoFile } from "@/lib/image-compress";
import PlaceAutocomplete, { type PlacePick } from "@/components/place-autocomplete";

type ReviewPromptData = { placeId: string; note: string | null; name: string };
type QueuedPhoto = { id: string; file: File; previewUrl: string };

type Props = {
  initial?: Partial<Restaurant>;
  action: (
    fd: FormData,
  ) => Promise<{ id?: number; placeId: string | null; note: string | null; name: string } | void>;
  submitLabel: string;
  /** Pass existing names to enable duplicate detection (used on "new" page). */
  existingNames?: string[];
  /** Map of place_id → restaurant name for duplicate place detection. */
  existingPlaceIds?: Record<string, string>;
  /** Cuisine options fetched from the DB; falls back to hardcoded CUISINES. */
  cuisines?: string[];
  /** Reusable vibe tags fetched from the DB; falls back to DEFAULT_VIBE_TAGS. */
  vibeTags?: string[];
  /** When set, "Place" becomes a Google Places Autocomplete that auto-fills city/coords. */
  googleMapsApiKey?: string;
};

const PLACE_TYPE_ACTIVE_STYLE: Record<PlaceType, string> = {
  Restaurant:
    "bg-amber-600 text-white border-amber-600 dark:bg-amber-500 dark:border-amber-500 dark:text-stone-950",
  Cafe:
    "bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:border-emerald-500 dark:text-stone-950",
  Bar:
    "bg-violet-600 text-white border-violet-600 dark:bg-violet-500 dark:border-violet-500 dark:text-stone-950",
  Dessert:
    "bg-rose-600 text-white border-rose-600 dark:bg-rose-500 dark:border-rose-500 dark:text-stone-950",
};

const PLACE_TYPE_BADGE_STYLE: Record<PlaceType, string> = {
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

function initialRatingStr(val: number | null | undefined): string {
  return val === null || val === undefined ? "" : String(val);
}

/**
 * Shared form used by "new" and "edit" pages. The parent passes a bound
 * server action so we don't need to care whether this is a create or update.
 */
export default function RestaurantForm({
  initial,
  action,
  submitLabel,
  existingNames,
  existingPlaceIds,
  cuisines: cuisinesProp,
  vibeTags: vibeTagsProp,
  googleMapsApiKey,
}: Props) {
  const router = useRouter();

  // Ensure Pastries is available and retired "Cafe" cuisine is hidden unless already selected.
  const cuisineList = useMemo(() => {
    const base = cuisinesProp && cuisinesProp.length > 0 ? cuisinesProp : CUISINES;
    const set = new Set<string>(base);
    set.add("Pastries");
    if (!initial?.cuisines?.includes("Cafe")) {
      set.delete("Cafe");
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [cuisinesProp, initial?.cuisines]);

  const [placeName, setPlaceName] = useState(initial?.name ?? "");
  const [city, setCity] = useState(initial?.city ?? "");
  const [geo, setGeo] = useState<{
    address: string;
    lat: number | null;
    lng: number | null;
    placeId: string;
  }>({
    address: initial?.address ?? "",
    lat: initial?.lat ?? null,
    lng: initial?.lng ?? null,
    placeId: initial?.place_id ?? "",
  });

  const [existingPhotos, setExistingPhotos] = useState<string[]>(initial?.photos ?? []);
  const [deletedPhotos, setDeletedPhotos] = useState<string[]>([]);
  const [queuedPhotos, setQueuedPhotos] = useState<QueuedPhoto[]>([]);
  const queuedPhotosRef = useRef<QueuedPhoto[]>(queuedPhotos);
  queuedPhotosRef.current = queuedPhotos;
  const savedResultRef = useRef<{
    id: number;
    placeId: string | null;
    note: string | null;
    name: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [duplicatePlaceMatch, setDuplicatePlaceMatch] = useState<string | null>(null);
  const [selectedPlaceTypes, setSelectedPlaceTypes] = useState<PlaceType[]>(() =>
    initial ? getPlaceTypes(initial) : ["Restaurant"],
  );
  const [selectedCuisines, setSelectedCuisines] = useState<Set<string>>(
    () => new Set(initial?.cuisines ?? []),
  );
  const [googleTypeSuggestion, setGoogleTypeSuggestion] = useState<string | null>(null);

  // 7 optional rating dimensions (controlled strings so typing/clearing is crisp).
  const [foodStr, setFoodStr] = useState(() => initialRatingStr(initial?.food));
  const [drinksStr, setDrinksStr] = useState(() => initialRatingStr(initial?.drinks));
  const [dessertStr, setDessertStr] = useState(() => initialRatingStr(initial?.dessert));
  const [ambianceStr, setAmbianceStr] = useState(() => initialRatingStr(initial?.ambiance));
  const [veganStr, setVeganStr] = useState(() => initialRatingStr(initial?.vegan_options));
  const [valueStr, setValueStr] = useState(() => initialRatingStr(initial?.value));
  const [serviceStr, setServiceStr] = useState(() => initialRatingStr(initial?.service));

  // Sound level & Vibe tags
  const [soundLevel, setSoundLevel] = useState<SoundLevel | null>(() =>
    normalizeSoundLevel(initial?.sound_level),
  );
  const [availableVibeTags, setAvailableVibeTags] = useState<string[]>(() => {
    const base =
      vibeTagsProp && vibeTagsProp.length > 0 ? vibeTagsProp : [...DEFAULT_VIBE_TAGS];
    const merged = new Set<string>([...base, ...(initial?.vibe_tags ?? [])]);
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  });
  const [selectedVibeTags, setSelectedVibeTags] = useState<Set<string>>(
    () => new Set(initial?.vibe_tags ?? []),
  );
  const [vibeFilter, setVibeFilter] = useState("");
  const [manageVibeTags, setManageVibeTags] = useState(false);
  const [vibeBusy, setVibeBusy] = useState(false);
  const [vibeError, setVibeError] = useState<string | null>(null);

  const togglePlaceType = useCallback((pt: PlaceType) => {
    setSelectedPlaceTypes((prev) => {
      const has = prev.includes(pt);
      if (has) {
        // Keep at least one place type selected.
        if (prev.length <= 1) return prev;
        return prev.filter((item) => item !== pt);
      }
      const next = new Set([...prev, pt]);
      return PLACE_TYPES.filter((t) => next.has(t));
    });
  }, []);

  const toggleCuisine = useCallback((name: string) => {
    setSelectedCuisines((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const toggleVibeTag = useCallback((tag: string) => {
    setSelectedVibeTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) next.delete(tag);
      else next.add(tag);
      return next;
    });
  }, []);

  const handleAddVibeTag = useCallback(async () => {
    const name = vibeFilter.trim();
    if (!name || vibeBusy) return;
    const existing = availableVibeTags.find(
      (t) => t.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      setSelectedVibeTags((prev) => new Set(prev).add(existing));
      setVibeFilter("");
      return;
    }

    setVibeBusy(true);
    setVibeError(null);
    try {
      const resp = await fetch("/api/admin/vibe-tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        name?: string;
        vibeTag?: { name: string };
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(json.error ?? `Failed to add tag (HTTP ${resp.status})`);
      }
      const createdName = json.name ?? json.vibeTag?.name ?? name;
      setAvailableVibeTags((prev) =>
        Array.from(new Set([...prev, createdName])).sort((a, b) => a.localeCompare(b)),
      );
      setSelectedVibeTags((prev) => new Set(prev).add(createdName));
      setVibeFilter("");
    } catch (err) {
      setVibeError(err instanceof Error ? err.message : "Failed to add vibe tag.");
    } finally {
      setVibeBusy(false);
    }
  }, [availableVibeTags, vibeBusy, vibeFilter]);

  const handleDeleteVibeTag = useCallback(
    async (tag: string) => {
      if (vibeBusy) return;
      if (
        typeof window !== "undefined" &&
        !window.confirm(`Delete vibe tag "${tag}" from the catalog and all places?`)
      ) {
        return;
      }
      setVibeBusy(true);
      setVibeError(null);
      try {
        const resp = await fetch("/api/admin/vibe-tags", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: tag }),
        });
        const json = (await resp.json().catch(() => ({}))) as { error?: string };
        if (!resp.ok) {
          throw new Error(json.error ?? `Failed to delete tag (HTTP ${resp.status})`);
        }
        setAvailableVibeTags((prev) => prev.filter((t) => t !== tag));
        setSelectedVibeTags((prev) => {
          const next = new Set(prev);
          next.delete(tag);
          return next;
        });
      } catch (err) {
        setVibeError(err instanceof Error ? err.message : "Failed to delete vibe tag.");
      } finally {
        setVibeBusy(false);
      }
    },
    [vibeBusy],
  );

  const handlePick = useCallback(
    (pick: PlacePick) => {
      setPlaceName(pick.name);
      if (pick.city) setCity(pick.city);
      setGeo({
        address: pick.address,
        lat: pick.lat,
        lng: pick.lng,
        placeId: pick.placeId,
      });
      setDuplicatePlaceMatch(
        pick.placeId && existingPlaceIds?.[pick.placeId]
          ? existingPlaceIds[pick.placeId]
          : null,
      );

      if (pick.googleType) setGoogleTypeSuggestion(pick.googleType);

      // Auto-select Place Types from Google Maps primary type.
      const suggestedTypes = suggestPlaceTypesFromGoogleType(
        pick.googleType,
        pick.googleTypeRaw,
      );
      if (suggestedTypes.length > 0) {
        setSelectedPlaceTypes(suggestedTypes);
      }

      // Auto-select cuisine from Google Maps primary type (additive).
      const best = matchCuisineFromGoogleType(
        pick.googleType,
        pick.googleTypeRaw,
        cuisineList,
      );
      if (best) {
        setSelectedCuisines((prev) => {
          if (prev.has(best)) return prev;
          const next = new Set(prev);
          next.add(best);
          return next;
        });
      }
    },
    [existingPlaceIds, cuisineList],
  );

  const scores: RatingScores = useMemo(
    () => ({
      food: parseRatingStr(foodStr),
      drinks: parseRatingStr(drinksStr),
      dessert: parseRatingStr(dessertStr),
      ambiance: parseRatingStr(ambianceStr),
      vegan_options: parseRatingStr(veganStr),
      value: parseRatingStr(valueStr),
      service: parseRatingStr(serviceStr),
    }),
    [foodStr, drinksStr, dessertStr, ambianceStr, veganStr, valueStr, serviceStr],
  );

  const lensPreviews = useMemo(
    () =>
      selectedPlaceTypes.map((pt) => ({
        type: pt,
        score: computeLensScore(pt, scores),
      })),
    [selectedPlaceTypes, scores],
  );

  const computedOverall = useMemo(
    () => computeOverallForPlaceTypes(selectedPlaceTypes, scores),
    [selectedPlaceTypes, scores],
  );

  const cuisineRequired = useMemo(
    () => requiresCuisine(selectedPlaceTypes),
    [selectedPlaceTypes],
  );

  const weightLabelFor = useCallback(
    (dim: RatingDimension): string | undefined => {
      const parts: string[] = [];
      for (const pt of selectedPlaceTypes) {
        const w = LENS_WEIGHTS[pt][dim];
        if (w && w > 0) {
          parts.push(selectedPlaceTypes.length === 1 ? `w=${w}` : `${pt} ${w}`);
        }
      }
      if (parts.length === 0) return "optional";
      return parts.join(" · ");
    },
    [selectedPlaceTypes],
  );

  const filteredVibeTags = useMemo(() => {
    const q = vibeFilter.trim().toLowerCase();
    if (!q) return availableVibeTags;
    return availableVibeTags.filter((t) => t.toLowerCase().includes(q));
  }, [availableVibeTags, vibeFilter]);

  const trimmedVibeFilter = vibeFilter.trim();
  const canAddVibeTag =
    trimmedVibeFilter.length > 0 &&
    !availableVibeTags.some((t) => t.toLowerCase() === trimmedVibeFilter.toLowerCase());

  const handleFilesChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const additions: QueuedPhoto[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setQueuedPhotos((prev) => [...prev, ...additions]);
    e.target.value = "";
  }, []);

  const removeQueuedPhoto = useCallback((id: string) => {
    setQueuedPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  useEffect(
    () => () => {
      queuedPhotosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    },
    [],
  );

  const removeExistingPhoto = useCallback((url: string) => {
    setExistingPhotos((prev) => prev.filter((u) => u !== url));
    setDeletedPhotos((prev) => [...prev, url]);
  }, []);

  const [isSaving, setIsSaving] = useState(false);
  const [saveStage, setSaveStage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [reviewPrompt, setReviewPrompt] = useState<ReviewPromptData | null>(null);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (isSaving) return;
      const fd = new FormData(e.currentTarget);
      // Photos are compressed client-side and uploaded individually via
      // /api/admin/restaurants/photos so we never hit Vercel's 4.5 MB payload cap.
      fd.delete("photos");
      setSubmitError(null);
      if (selectedPlaceTypes.length === 0) {
        setSubmitError("Pick at least one place type.");
        return;
      }
      if (requiresCuisine(selectedPlaceTypes) && selectedCuisines.size === 0) {
        setSubmitError("Pick at least one cuisine.");
        return;
      }
      const pendingPhotos = [...queuedPhotos];
      setIsSaving(true);
      try {
        const compressed: { queued: QueuedPhoto; file: File }[] = [];
        if (pendingPhotos.length > 0) {
          setSaveStage(
            pendingPhotos.length === 1
              ? "Compressing photo…"
              : `Compressing ${pendingPhotos.length} photos…`,
          );
          for (const item of pendingPhotos) {
            const out = await compressPhotoFile(item.file);
            compressed.push({ queued: item, file: out });
          }
        }

        let saved = savedResultRef.current;
        if (!saved) {
          setSaveStage("Saving…");
          const result = await action(fd);
          setDeletedPhotos([]);
          if (result && typeof result.id === "number") {
            saved = {
              id: result.id,
              placeId: result.placeId ?? null,
              note: result.note ?? null,
              name: result.name,
            };
            if (!initial?.id) {
              // Remember the newly created restaurant ID so retrying a failed
              // photo upload does not create a duplicate restaurant row.
              savedResultRef.current = saved;
            }
          } else if (result) {
            if (result.placeId) {
              setReviewPrompt({
                placeId: result.placeId,
                note: result.note ?? null,
                name: result.name,
              });
            } else {
              router.push("/admin/restaurants");
            }
            return;
          } else {
            router.push("/admin/restaurants");
            return;
          }
        }

        if (compressed.length > 0 && saved) {
          for (let i = 0; i < compressed.length; i++) {
            const { queued, file } = compressed[i];
            setSaveStage(
              compressed.length === 1
                ? "Uploading photo…"
                : `Uploading photo ${i + 1} of ${compressed.length}…`,
            );
            const photoFd = new FormData();
            photoFd.set("restaurant_id", String(saved.id));
            photoFd.set("photo", file, file.name);
            const resp = await fetch("/api/admin/restaurants/photos", {
              method: "POST",
              body: photoFd,
            });
            if (!resp.ok) {
              let errMsg = `Photo upload failed (HTTP ${resp.status}).`;
              try {
                const json = (await resp.json()) as { error?: string };
                if (json.error) errMsg = json.error;
              } catch {
                // Non-JSON response (e.g. proxy 413 text)
              }
              throw new Error(
                `Restaurant saved, but photo ${i + 1} failed: ${errMsg} Tap "${submitLabel}" to retry remaining photos.`,
              );
            }
            const json = (await resp.json()) as { urls?: string[] };
            const uploadedUrl = json.urls?.[0];
            URL.revokeObjectURL(queued.previewUrl);
            setQueuedPhotos((prev) => prev.filter((p) => p.id !== queued.id));
            if (uploadedUrl) {
              setExistingPhotos((prev) =>
                prev.includes(uploadedUrl) ? prev : [...prev, uploadedUrl],
              );
            }
          }
        }

        savedResultRef.current = null;
        if (saved.placeId) {
          setReviewPrompt({
            placeId: saved.placeId,
            note: saved.note ?? null,
            name: saved.name,
          });
        } else {
          router.push("/admin/restaurants");
        }
      } catch (err) {
        if (isRedirectError(err)) throw err;
        setSubmitError(err instanceof Error ? err.message : "An unexpected error occurred.");
      } finally {
        setIsSaving(false);
        setSaveStage(null);
      }
    },
    [
      action,
      initial?.id,
      isSaving,
      queuedPhotos,
      router,
      selectedCuisines,
      selectedPlaceTypes,
      submitLabel,
    ],
  );

  // Case-insensitive duplicate check
  const duplicateMatch = existingNames?.find(
    (n) => n.toLowerCase() === placeName.trim().toLowerCase(),
  );

  return (
    <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {duplicateMatch && (
        <div className="sm:col-span-2 rounded-md border border-amber-300 dark:border-amber-600 bg-amber-50 dark:bg-amber-900/30 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          A restaurant named <strong>{duplicateMatch}</strong> already exists. Are you sure you
          want to create another?
        </div>
      )}
      {submitError && (
        <div className="sm:col-span-2 rounded-md border border-red-300 dark:border-red-600 bg-red-50 dark:bg-red-900/30 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          <strong>Error:</strong> {submitError}
        </div>
      )}
      {duplicatePlaceMatch && (
        <div className="sm:col-span-2 rounded-md border border-red-300 dark:border-red-600 bg-red-50 dark:bg-red-900/30 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          This exact place is already saved as <strong>{duplicatePlaceMatch}</strong>. Adding it
          again will be rejected.
        </div>
      )}

      {/* Place & City */}
      <div>
        <label className="block text-sm font-medium mb-1">
          Place<span className="text-red-500"> *</span>
          {googleMapsApiKey && (
            <span className="text-xs text-stone-400 ml-1.5">Google Places</span>
          )}
        </label>
        {googleMapsApiKey ? (
          <PlaceAutocomplete
            apiKey={googleMapsApiKey}
            initialName={initial?.name}
            inputName="name"
            required
            onPick={handlePick}
            onTextChange={setPlaceName}
          />
        ) : (
          <input
            type="text"
            name="name"
            required
            defaultValue={initial?.name ?? ""}
            onChange={(e) => setPlaceName(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
          />
        )}
        {geo.address && (
          <p className="text-xs text-stone-500 mt-1 truncate" title={geo.address}>
            📍 {geo.address}
          </p>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium mb-1">
          City<span className="text-red-500"> *</span>
        </label>
        <input
          type="text"
          name="city"
          required
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
        />
      </div>

      <input type="hidden" name="address" value={geo.address} />
      <input type="hidden" name="lat" value={geo.lat ?? ""} />
      <input type="hidden" name="lng" value={geo.lng ?? ""} />
      <input type="hidden" name="place_id" value={geo.placeId} />

      {/* Multi-select Place Types + Live per-type lens score preview banner */}
      <div className="sm:col-span-2">
        <div className="flex items-baseline justify-between mb-1.5">
          <label className="block text-sm font-medium">
            Place Types<span className="text-red-500"> *</span>
          </label>
          <span className="text-xs text-stone-400">
            Select all that apply (hybrids get a score per lens)
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {PLACE_TYPES.map((pt) => {
            const active = selectedPlaceTypes.includes(pt);
            return (
              <button
                key={pt}
                type="button"
                onClick={() => togglePlaceType(pt)}
                aria-pressed={active}
                className={`px-3.5 py-1.5 text-sm font-medium rounded-full border transition-colors ${
                  active
                    ? PLACE_TYPE_ACTIVE_STYLE[pt]
                    : "border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-600 dark:text-stone-400 hover:border-stone-400 dark:hover:border-stone-500"
                }`}
              >
                {pt}
              </button>
            );
          })}
        </div>

        {/* Hidden place_type + synced legacy category inputs */}
        {selectedPlaceTypes.map((pt) => (
          <input key={pt} type="hidden" name="place_type" value={pt} />
        ))}
        <input type="hidden" name="category" value={selectedPlaceTypes[0] ?? "Restaurant"} />

        {/* Live per-type lens score preview banner */}
        <div className="mt-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
              Lens Preview
            </span>
            {lensPreviews.map(({ type, score }) => (
              <span
                key={type}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-medium rounded-full border ${PLACE_TYPE_BADGE_STYLE[type]}`}
              >
                <span>{type}</span>
                <span className="font-semibold tabular-nums">
                  {score !== null ? fmt(score, 2) : "—"}
                </span>
              </span>
            ))}
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-xs text-stone-500">
              {computedOverall !== null ? "Overall" : "Want to Go (unrated)"}
            </span>
            <span
              className={`text-lg font-bold tabular-nums ${ratingColorClass(computedOverall)}`}
            >
              {computedOverall !== null ? fmt(computedOverall, 2) : "—"}
            </span>
          </div>
          <input
            type="hidden"
            name="overall"
            value={computedOverall !== null ? computedOverall.toFixed(2) : ""}
          />
        </div>
      </div>

      {/* Multi-select Cuisines */}
      <div className="sm:col-span-2">
        <div className="flex items-baseline justify-between mb-1">
          <label className="block text-sm font-medium">
            Cuisines
            {cuisineRequired ? (
              <span className="text-red-500"> *</span>
            ) : (
              <span className="text-xs font-normal text-stone-400 ml-1.5">
                (optional for Cafe / Bar)
              </span>
            )}
          </label>
          <span className="text-xs text-stone-400">{selectedCuisines.size} selected</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-3 gap-y-1.5 rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 p-3 max-h-56 overflow-y-auto">
          {cuisineList.map((c) => {
            const checked = selectedCuisines.has(c);
            return (
              <label key={c} className="flex items-center gap-2 text-sm cursor-pointer select-none">
                <input
                  type="checkbox"
                  name="cuisine"
                  value={c}
                  checked={checked}
                  onChange={() => toggleCuisine(c)}
                  className="h-4 w-4 rounded border-stone-300 dark:border-stone-700"
                />
                <span className={checked ? "font-medium" : "text-stone-600 dark:text-stone-400"}>
                  {c}
                </span>
              </label>
            );
          })}
        </div>
        {googleTypeSuggestion && (
          <p className="text-xs text-stone-400 mt-1">
            Google Maps:{" "}
            <span className="font-medium text-stone-500">{googleTypeSuggestion}</span>
          </p>
        )}
      </div>

      {/* What You Had — all optional / clearable */}
      <div className="sm:col-span-2 pt-2">
        <div className="flex items-baseline justify-between mb-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            What You Had
          </h2>
          <span className="text-xs text-stone-400">
            Optional — leave blank if you didn&apos;t order it
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ClearableNumField
            label="Food"
            name="food"
            weightHint={weightLabelFor("food")}
            value={foodStr}
            onChange={setFoodStr}
          />
          <ClearableNumField
            label="Drinks"
            name="drinks"
            weightHint={weightLabelFor("drinks")}
            value={drinksStr}
            onChange={setDrinksStr}
          />
          <ClearableNumField
            label="Dessert / Pastries"
            name="dessert"
            weightHint={weightLabelFor("dessert")}
            value={dessertStr}
            onChange={setDessertStr}
          />
        </div>
      </div>

      {/* The Spot — always visible across all 4 types */}
      <div className="sm:col-span-2 pt-1">
        <div className="flex items-baseline justify-between mb-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            The Spot
          </h2>
          <span className="text-xs text-stone-400">Applies across all place types</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ClearableNumField
            label="Vibe / Ambiance"
            name="ambiance"
            weightHint={weightLabelFor("ambiance")}
            value={ambianceStr}
            onChange={setAmbianceStr}
          />
          <ClearableNumField
            label="Vegan Options"
            name="vegan_options"
            weightHint={weightLabelFor("vegan_options")}
            value={veganStr}
            onChange={setVeganStr}
          />
          <ClearableNumField
            label="Value"
            name="value"
            weightHint={weightLabelFor("value")}
            value={valueStr}
            onChange={setValueStr}
          />
          <ClearableNumField
            label="Service"
            name="service"
            weightHint={weightLabelFor("service")}
            value={serviceStr}
            onChange={setServiceStr}
          />
        </div>
      </div>

      {/* Sound Level & Vibe Tags */}
      <div className="sm:col-span-2 rounded-lg border border-stone-200 dark:border-stone-800 p-4 space-y-4">
        <div>
          <div className="flex items-baseline justify-between mb-2">
            <label className="block text-sm font-medium">Sound Level</label>
            {soundLevel && (
              <button
                type="button"
                onClick={() => setSoundLevel(null)}
                className="text-xs text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {SOUND_LEVELS.map((level) => {
              const active = soundLevel === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => setSoundLevel((prev) => (prev === level ? null : level))}
                  aria-pressed={active}
                  className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors ${
                    active
                      ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                      : "border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-600 dark:text-stone-400 hover:border-stone-400 dark:hover:border-stone-500"
                  }`}
                >
                  {level}
                </button>
              );
            })}
          </div>
          <input type="hidden" name="sound_level" value={soundLevel ?? ""} />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className="block text-sm font-medium">
              Vibe Tags{" "}
              <span className="text-xs font-normal text-stone-400">
                ({selectedVibeTags.size} selected)
              </span>
            </label>
            <button
              type="button"
              onClick={() => setManageVibeTags((m) => !m)}
              className={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                manageVibeTags
                  ? "border-red-300 text-red-700 bg-red-50 dark:border-red-800 dark:text-red-300 dark:bg-red-950/40"
                  : "border-stone-300 dark:border-stone-700 text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-stone-800"
              }`}
            >
              {manageVibeTags ? "Done managing" : "Manage"}
            </button>
          </div>

          <div className="flex gap-2 mb-3">
            <input
              type="text"
              value={vibeFilter}
              onChange={(e) => setVibeFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (canAddVibeTag) void handleAddVibeTag();
                }
              }}
              placeholder="Filter or add a vibe tag…"
              className="flex-1 px-3 py-1.5 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
            />
            {canAddVibeTag && (
              <button
                type="button"
                disabled={vibeBusy}
                onClick={() => void handleAddVibeTag()}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                + Add &ldquo;{trimmedVibeFilter}&rdquo;
              </button>
            )}
          </div>

          {vibeError && (
            <p className="text-xs text-red-600 dark:text-red-400 mb-2">{vibeError}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {filteredVibeTags.map((tag) => {
              const active = selectedVibeTags.has(tag);
              return (
                <div
                  key={tag}
                  className={`inline-flex items-center rounded-full border text-xs font-medium transition-colors ${
                    active
                      ? "bg-stone-900 text-stone-50 border-stone-900 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-100"
                      : "border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-600 dark:text-stone-400"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleVibeTag(tag)}
                    aria-pressed={active}
                    className="px-3 py-1"
                  >
                    {tag}
                  </button>
                  {manageVibeTags && (
                    <button
                      type="button"
                      disabled={vibeBusy}
                      onClick={() => void handleDeleteVibeTag(tag)}
                      title={`Delete "${tag}"`}
                      aria-label={`Delete vibe tag ${tag}`}
                      className={`pr-2.5 pl-0.5 py-1 hover:text-red-500 disabled:opacity-50 ${
                        active
                          ? "text-stone-300 dark:text-stone-600"
                          : "text-stone-400"
                      }`}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            {filteredVibeTags.length === 0 && !canAddVibeTag && (
              <span className="text-xs text-stone-400">No vibe tags match.</span>
            )}
          </div>

          {Array.from(selectedVibeTags).map((tag) => (
            <input key={tag} type="hidden" name="vibe_tag" value={tag} />
          ))}
        </div>
      </div>

      {/* Visit Date */}
      <DateField
        label="Visit Date"
        name="last_visited"
        defaultValue={initial?.last_visited ?? new Date().toISOString().slice(0, 10)}
      />

      {/* Note */}
      <div className="sm:col-span-2">
        <label className="block text-sm font-medium mb-1">Note</label>
        <textarea
          name="note"
          rows={5}
          defaultValue={initial?.note ?? ""}
          className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
        />
      </div>

      {/* Photos */}
      <div className="sm:col-span-2">
        <label className="block text-sm font-medium mb-2">Photos</label>
        {existingPhotos.length > 0 && (
          <div className="flex flex-wrap gap-3 mb-3">
            {existingPhotos.map((url) => (
              <div key={url} className="relative group w-24 h-24">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt=""
                  className="w-24 h-24 object-cover rounded-md border border-stone-200 dark:border-stone-700"
                />
                <button
                  type="button"
                  onClick={() => removeExistingPhoto(url)}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  aria-label="Remove photo"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {queuedPhotos.length > 0 && (
          <div className="flex flex-wrap gap-3 mb-3">
            {queuedPhotos.map((item) => (
              <div key={item.id} className="relative group w-24 h-24">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.previewUrl}
                  alt=""
                  className="w-24 h-24 object-cover rounded-md border border-stone-300 dark:border-stone-700 opacity-85"
                />
                <button
                  type="button"
                  onClick={() => removeQueuedPhoto(item.id)}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-stone-800 text-white text-xs flex items-center justify-center sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                  aria-label="Remove selected photo"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          name="photos"
          accept="image/*"
          multiple
          onChange={handleFilesChange}
          className="block w-full text-sm text-stone-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-sm file:bg-stone-100 dark:file:bg-stone-800 file:text-stone-700 dark:file:text-stone-300 hover:file:bg-stone-200 dark:hover:file:bg-stone-700"
        />
        <input type="hidden" name="existing_photos" value={JSON.stringify(existingPhotos)} />
        <input type="hidden" name="deleted_photos" value={JSON.stringify(deletedPhotos)} />
      </div>

      <div className="sm:col-span-2 flex items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={isSaving}
          className="px-4 py-2 text-sm rounded-md bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900 hover:opacity-90 disabled:opacity-50"
        >
          {isSaving ? (saveStage ?? "Saving…") : submitLabel}
        </button>
        <Link href="/admin/restaurants" className="text-sm text-stone-500 hover:underline">
          Cancel
        </Link>
      </div>

      {reviewPrompt && (
        <GoogleReviewPrompt
          data={reviewPrompt}
          onDismiss={() => router.push("/admin/restaurants")}
        />
      )}
    </form>
  );
}

function GoogleReviewPrompt({
  data,
  onDismiss,
}: {
  data: ReviewPromptData;
  onDismiss: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const reviewUrl = `https://search.google.com/local/writereview?placeid=${data.placeId}`;

  useEffect(() => {
    if (data.note) {
      navigator.clipboard
        .writeText(data.note)
        .then(() => setCopied(true))
        .catch(() => {});
    }
  }, [data.note]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onClick={onDismiss}
    >
      <div
        className="bg-white dark:bg-stone-900 rounded-xl shadow-2xl p-6 max-w-sm w-full mx-4 border border-stone-200 dark:border-stone-700"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold mb-1">Leave a Google Review?</h2>
        <p className="text-sm text-stone-500 mb-1">
          {data.note
            ? "Your review text has been copied to your clipboard — paste it into Google."
            : `Share your experience at ${data.name} on Google.`}
        </p>
        {copied && (
          <p className="text-xs text-green-600 dark:text-green-400 mb-3">
            ✓ Review copied to clipboard
          </p>
        )}
        {!copied && data.note && (
          <p className="text-xs text-stone-400 mb-3">Copying to clipboard…</p>
        )}
        <div className="flex flex-col gap-2 mt-4">
          <a
            href={reviewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 text-sm rounded-md bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900 hover:opacity-90 text-center font-medium"
          >
            Leave a Google Review ↗
          </a>
          <button
            type="button"
            onClick={onDismiss}
            className="px-4 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-300"
          >
            Maybe later
          </button>
        </div>
      </div>
    </div>
  );
}

function ClearableNumField({
  label,
  name,
  weightHint,
  value,
  onChange,
}: {
  label: string;
  name: string;
  weightHint?: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div>
      <label className="flex items-baseline justify-between gap-2 text-sm font-medium mb-1">
        <span>{label}</span>
        {weightHint && (
          <span className="text-[11px] font-normal text-stone-400 truncate">{weightHint}</span>
        )}
      </label>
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
          className="w-full px-3 py-2 pr-8 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 tabular-nums"
        />
        {value !== "" && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label={`Clear ${label}`}
            title={`Clear ${label}`}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center text-xs"
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}

function DateField({
  label,
  name,
  defaultValue,
}: {
  label: string;
  name: string;
  defaultValue?: string;
}) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{label}</label>
      <input
        type="date"
        name={name}
        defaultValue={defaultValue ?? ""}
        className="w-full px-3 py-2 text-sm rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900"
      />
    </div>
  );
}
