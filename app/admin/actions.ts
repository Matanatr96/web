"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import sharp from "sharp";
import { isAdmin, logIn, logOut } from "@/lib/auth";
import { getServiceClient } from "@/lib/supabase";
import type { PlaceType, RestaurantInput, SoundLevel } from "@/lib/types";
import {
  computeOverallForPlaceTypes,
  getPlaceTypes,
  normalizePlaceType,
  normalizePlaceTypes,
  normalizeSoundLevel,
  requiresCuisine,
} from "@/lib/utils";
import { isRatedRestaurant } from "@/lib/restaurants-query";
import { weightedMeanRatings } from "@/lib/restaurant-visits";

/** Parse a FormData value as a decimal number, or null if empty. */
function num(fd: FormData, key: string): number | null {
  const v = fd.get(key);
  if (v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return n;
}

/** Parse a FormData value as a required, trimmed string. Throws if empty. */
function requiredStr(fd: FormData, key: string): string {
  const v = fd.get(key);
  if (v === null) throw new Error(`Missing field: ${key}`);
  const s = String(v).trim();
  if (!s) throw new Error(`Field ${key} is required.`);
  return s;
}

function optionalStr(fd: FormData, key: string): string | null {
  const v = fd.get(key);
  if (v === null) return null;
  const s = String(v).trim();
  return s || null;
}

/**
 * Parse a list of strings from FormData supporting repeated fields (singular
 * or plural key) as well as a JSON-encoded string array.
 */
function parseStringList(fd: FormData, singularKey: string, pluralKey: string): string[] {
  const rawValues = [...fd.getAll(singularKey), ...fd.getAll(pluralKey)];
  const out: string[] = [];
  const seen = new Set<string>();

  const push = (val: string) => {
    const trimmed = val.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  };

  for (const v of rawValues) {
    const s = String(v).trim();
    if (!s) continue;
    if (s.startsWith("[")) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === "string") push(item);
          }
          continue;
        }
      } catch {
        // Fall through to treating as a plain string
      }
    }
    push(s);
  }
  return out;
}

function parsePlaceTypes(fd: FormData): PlaceType[] {
  const rawList = parseStringList(fd, "place_type", "place_types");
  const normalized = normalizePlaceTypes(rawList);
  if (normalized.length > 0) return normalized;

  const legacyCategory = optionalStr(fd, "category");
  if (!legacyCategory) {
    throw new Error("Pick at least one place type.");
  }
  const norm = normalizePlaceType(legacyCategory);
  if (!norm) {
    throw new Error(`Unsupported category/place type: ${legacyCategory}`);
  }
  return [norm];
}

function parseSoundLevel(fd: FormData): SoundLevel | null {
  const raw = optionalStr(fd, "sound_level");
  if (!raw) return null;
  const normalized = normalizeSoundLevel(raw);
  if (!normalized) {
    throw new Error(`Invalid sound_level: ${raw}`);
  }
  return normalized;
}

function extractAtmosphereUpdate(fd: FormData): Record<string, unknown> {
  const update: Record<string, unknown> = {};
  if (fd.has("sound_level")) {
    update.sound_level = parseSoundLevel(fd);
  }
  if (fd.has("vibe_tag") || fd.has("vibe_tags")) {
    update.vibe_tags = parseStringList(fd, "vibe_tag", "vibe_tags");
  }
  return update;
}

async function assertAdmin() {
  if (!(await isAdmin())) {
    throw new Error("Not authorized.");
  }
}

type BuiltInput = {
  row: Omit<RestaurantInput, "photos" | "cuisines">;
  cuisines: string[];
};

function buildInput(fd: FormData): BuiltInput {
  const place_types = parsePlaceTypes(fd);
  const category = place_types[0];

  const unratedFlag = optionalStr(fd, "unrated") === "true";
  const rawFood = num(fd, "food");
  const rawDrinks = num(fd, "drinks");
  const rawDessert = num(fd, "dessert");
  const rawValue = num(fd, "value");
  const rawService = num(fd, "service");
  const rawAmbiance = num(fd, "ambiance");
  const rawVegan = num(fd, "vegan_options");

  const allSubRatingsEmpty =
    rawFood === null &&
    rawDrinks === null &&
    rawDessert === null &&
    rawValue === null &&
    rawService === null &&
    rawAmbiance === null &&
    rawVegan === null;

  const isUnrated = unratedFlag || allSubRatingsEmpty;

  const food = isUnrated ? null : rawFood;
  const drinks = isUnrated ? null : rawDrinks;
  const dessert = isUnrated ? null : rawDessert;
  const value = isUnrated ? null : rawValue;
  const service = isUnrated ? null : rawService;
  const ambiance = isUnrated ? null : rawAmbiance;
  const vegan_options = isUnrated ? null : rawVegan;

  let overall: number | null;
  if (isUnrated) {
    overall = 0;
  } else {
    // Use the form value first if supplied, fall back to server-side 4-mode lens compute.
    overall = num(fd, "overall");
    if (overall === null) {
      overall = computeOverallForPlaceTypes(place_types, {
        food,
        drinks,
        dessert,
        value,
        service,
        ambiance,
        vegan_options,
      });
    }
    if (overall === null) {
      throw new Error("Overall could not be computed — fill in at least one rating.");
    }
  }

  // Cuisines come from multiple checkbox inputs all named "cuisine".
  const cuisines = Array.from(
    new Set(
      fd.getAll("cuisine")
        .map((v) => String(v).trim())
        .filter((s) => s.length > 0),
    ),
  );
  if (requiresCuisine(place_types) && cuisines.length === 0) {
    throw new Error("Pick at least one cuisine.");
  }

  const sound_level = parseSoundLevel(fd);
  const vibe_tags = parseStringList(fd, "vibe_tag", "vibe_tags");

  return {
    row: {
      name: requiredStr(fd, "name"),
      city: requiredStr(fd, "city"),
      category,
      place_types,
      overall,
      food,
      drinks,
      dessert,
      value,
      service,
      ambiance,
      vegan_options,
      sound_level,
      vibe_tags,
      note: optionalStr(fd, "note"),
      last_visited: isUnrated
        ? null
        : (optionalStr(fd, "last_visited") ?? new Date().toISOString().slice(0, 10)),
      address: optionalStr(fd, "address"),
      lat: num(fd, "lat"),
      lng: num(fd, "lng"),
      place_id: optionalStr(fd, "place_id"),
    },
    cuisines,
  };
}

/**
 * Replace all cuisine associations for `restaurantId` in `restaurant_cuisines`.
 *
 * @param restaurantId - Target restaurant primary key.
 * @param cuisines - List of canonical cuisine names to associate.
 */
export async function replaceCuisines(restaurantId: number, cuisines: string[]): Promise<void> {
  const supabase = getServiceClient();
  const { error: delErr } = await supabase
    .from("restaurant_cuisines")
    .delete()
    .eq("restaurant_id", restaurantId);
  if (delErr) throw new Error(`Cuisine reset failed: ${delErr.message}`);
  if (cuisines.length === 0) return;
  const rows = cuisines.map((c) => ({ restaurant_id: restaurantId, cuisine_name: c }));
  const { error: insErr } = await supabase.from("restaurant_cuisines").insert(rows);
  if (insErr) throw new Error(`Cuisine insert failed: ${insErr.message}`);
}

/**
 * Compress raw image buffers to WebP (`<= 1800x1800`, quality 82) and upload
 * them to the public `restaurant-photos` Supabase Storage bucket.
 *
 * @param restaurantId - Target restaurant primary key used as storage prefix.
 * @param buffers - Raw image buffers to compress and upload.
 * @returns Array of public Supabase Storage URLs for the uploaded photos.
 */
export async function uploadPhotoBuffers(
  restaurantId: number,
  buffers: Buffer[],
): Promise<string[]> {
  if (buffers.length === 0) return [];
  const supabase = getServiceClient();
  const urls: string[] = [];
  for (const raw of buffers) {
    const compressed = await sharp(raw)
      .rotate()
      .resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const path = `${restaurantId}/${crypto.randomUUID()}.webp`;
    const { error } = await supabase.storage
      .from("restaurant-photos")
      .upload(path, compressed, { contentType: "image/webp", upsert: false });
    if (error) throw new Error(`Photo upload failed: ${error.message}`);
    const { data } = supabase.storage.from("restaurant-photos").getPublicUrl(path);
    urls.push(data.publicUrl);
  }
  return urls;
}

async function uploadPhotos(restaurantId: number, files: File[]): Promise<string[]> {
  if (files.length === 0) return [];
  const buffers: Buffer[] = [];
  for (const file of files) {
    buffers.push(Buffer.from(await file.arrayBuffer()));
  }
  return uploadPhotoBuffers(restaurantId, buffers);
}

/**
 * Remove photo objects from the `restaurant-photos` Supabase Storage bucket
 * given their public URLs.
 *
 * @param urls - Public storage URLs to delete.
 */
export async function deletePhotosFromStorage(urls: string[]): Promise<void> {
  if (urls.length === 0) return;
  const supabase = getServiceClient();
  const marker = "/restaurant-photos/";
  const paths = urls
    .map((url) => { const idx = url.indexOf(marker); return idx >= 0 ? url.slice(idx + marker.length) : null; })
    .filter((p): p is string => p !== null);
  if (paths.length === 0) return;
  const { error } = await supabase.storage.from("restaurant-photos").remove(paths);
  if (error) throw new Error(`Photo delete failed: ${error.message}`);
}

export async function loginAction(_state: unknown, fd: FormData) {
  const password = String(fd.get("password") ?? "");
  const ok = await logIn(password);
  if (!ok) {
    return { error: "Incorrect password." };
  }
  redirect("/admin");
}

export async function logoutAction() {
  await logOut();
  redirect("/admin/login");
}

export async function createRestaurant(fd: FormData): Promise<{ id: number; placeId: string | null; note: string | null; name: string }> {
  await assertAdmin();
  const { row, cuisines } = buildInput(fd);
  const supabase = getServiceClient();
  const { data, error } = await supabase.from("restaurants").insert(row).select("id").single();
  if (error) throw new Error(`Insert failed: ${error.message}`);

  await replaceCuisines(data.id, cuisines);

  if (isRatedRestaurant(row)) {
    const visitedOn = row.last_visited ?? new Date().toISOString().slice(0, 10);
    const { error: visitErr } = await supabase.from("restaurant_visits").insert({
      restaurant_id: data.id,
      visited_on: visitedOn,
      comment: row.note,
      food: row.food,
      drinks: row.drinks,
      dessert: row.dessert,
      value: row.value,
      service: row.service,
      ambiance: row.ambiance,
      vegan_options: row.vegan_options,
      overall: row.overall,
    });
    if (visitErr) throw new Error(`Initial visit insert failed: ${visitErr.message}`);
    await recomputeRestaurantFromVisits(data.id);
  }

  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 0) {
    const photos = await uploadPhotos(data.id, files);
    await supabase.from("restaurants").update({ photos }).eq("id", data.id);
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  return { id: data.id, placeId: row.place_id ?? null, note: row.note ?? null, name: row.name };
}

export async function updateRestaurant(id: number, fd: FormData): Promise<{ id: number; placeId: string | null; note: string | null; name: string }> {
  await assertAdmin();
  const { row, cuisines } = buildInput(fd);
  const supabase = getServiceClient();

  const deletedPhotos: string[] = JSON.parse(optionalStr(fd, "deleted_photos") ?? "[]");
  await deletePhotosFromStorage(deletedPhotos);

  const files = fd.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const newUrls = await uploadPhotos(id, files);

  const existingPhotos: string[] = JSON.parse(optionalStr(fd, "existing_photos") ?? "[]");
  const photos = [...existingPhotos, ...newUrls];

  const { error } = await supabase.from("restaurants").update({ ...row, photos: photos.length ? photos : null }).eq("id", id);
  if (error) throw new Error(`Update failed: ${error.message}`);
  await replaceCuisines(id, cuisines);

  // If an unrated bookmark is being rated for the first time and has no visits yet,
  // record the initial visit row so visit_count becomes 1.
  if (isRatedRestaurant(row)) {
    const { count } = await supabase
      .from("restaurant_visits")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", id);
    if ((count ?? 0) === 0) {
      const visitedOn = row.last_visited ?? new Date().toISOString().slice(0, 10);
      await supabase.from("restaurant_visits").insert({
        restaurant_id: id,
        visited_on: visitedOn,
        comment: row.note,
        food: row.food,
        drinks: row.drinks,
        dessert: row.dessert,
        value: row.value,
        service: row.service,
        ambiance: row.ambiance,
        vegan_options: row.vegan_options,
        overall: row.overall,
      });
      await recomputeRestaurantFromVisits(id);
    }
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  revalidatePath(`/restaurant/${id}`);
  return { id, placeId: row.place_id ?? null, note: row.note ?? null, name: row.name };
}

// _fd is required for compatibility with <form action={...}>, which always
// passes a FormData even when the action only needs the bound id.
export async function deleteRestaurant(id: number, _fd?: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();

  const { data } = await supabase.from("restaurants").select("photos").eq("id", id).single();
  if (data?.photos?.length) await deletePhotosFromStorage(data.photos);

  const { error } = await supabase.from("restaurants").delete().eq("id", id);
  if (error) throw new Error(`Delete failed: ${error.message}`);
  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/map");
  revalidatePath("/admin");
}

export async function addCuisine(_state: unknown, fd: FormData) {
  await assertAdmin();
  const name = requiredStr(fd, "name");
  const supabase = getServiceClient();
  const { error } = await supabase.from("cuisines").insert({ name });
  if (error) {
    if (error.code === "23505") return { error: `"${name}" already exists.` };
    throw new Error(`Insert failed: ${error.message}`);
  }
  revalidatePath("/admin");
  return { error: null };
}

export async function updateCuisine(_state: unknown, fd: FormData) {
  await assertAdmin();
  const id = Number(fd.get("id"));
  const name = requiredStr(fd, "name");
  const supabase = getServiceClient();
  const { error } = await supabase.from("cuisines").update({ name }).eq("id", id);
  if (error) {
    if (error.code === "23505") return { error: `"${name}" already exists.` };
    throw new Error(`Update failed: ${error.message}`);
  }
  revalidatePath("/admin");
  return { error: null };
}

export async function deleteCuisine(id: number, _fd?: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();
  const { error } = await supabase.from("cuisines").delete().eq("id", id);
  if (error) throw new Error(`Delete failed: ${error.message}`);
  revalidatePath("/admin");
}

/**
 * Create a new reusable vibe tag in the `vibe_tags` catalog table.
 */
export async function addVibeTag(_state: unknown, fd: FormData) {
  await assertAdmin();
  const name = requiredStr(fd, "name");
  const supabase = getServiceClient();
  const { error } = await supabase.from("vibe_tags").insert({ name });
  if (error) {
    if (error.code === "23505") return { error: `"${name}" already exists.` };
    throw new Error(`Insert failed: ${error.message}`);
  }
  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  return { error: null };
}

/**
 * Delete a vibe tag by catalog `id` or `name` from `vibe_tags` AND strip it
 * from every restaurant's `vibe_tags` array.
 */
export async function deleteVibeTag(nameOrId: string | number, _fd?: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();

  let tagName: string;
  if (typeof nameOrId === "number") {
    const { data, error: fetchErr } = await supabase
      .from("vibe_tags")
      .select("name")
      .eq("id", nameOrId)
      .maybeSingle();
    if (fetchErr) throw new Error(`Vibe tag lookup failed: ${fetchErr.message}`);
    tagName = data?.name ?? "";
    const { error: delErr } = await supabase.from("vibe_tags").delete().eq("id", nameOrId);
    if (delErr) throw new Error(`Delete failed: ${delErr.message}`);
  } else {
    tagName = nameOrId.trim();
    if (!tagName) throw new Error("Vibe tag name is required.");
    const { error: delErr } = await supabase.from("vibe_tags").delete().eq("name", tagName);
    if (delErr) throw new Error(`Delete failed: ${delErr.message}`);
  }

  if (tagName) {
    const { data: affected, error: listErr } = await supabase
      .from("restaurants")
      .select("id, vibe_tags")
      .contains("vibe_tags", [tagName]);
    if (listErr) {
      throw new Error(`Failed to find restaurants with vibe tag "${tagName}": ${listErr.message}`);
    }
    for (const row of affected ?? []) {
      const nextTags = (Array.isArray(row.vibe_tags) ? row.vibe_tags : []).filter(
        (t: string) => t !== tagName,
      );
      const { error: updErr } = await supabase
        .from("restaurants")
        .update({ vibe_tags: nextTags })
        .eq("id", row.id);
      if (updErr) {
        throw new Error(`Failed to strip vibe tag from restaurant #${row.id}: ${updErr.message}`);
      }
    }
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
}

/**
 * Recompute the recency-weighted ratings for a restaurant from its visit log
 * across all 7 dimensions and write the result back to the restaurants row.
 * Also refreshes the cached visit_count and last_visited.
 *
 * @param restaurantId - Target restaurant primary key.
 */
export async function recomputeRestaurantFromVisits(restaurantId: number): Promise<void> {
  const supabase = getServiceClient();
  const { data: rest, error: restErr } = await supabase
    .from("restaurants")
    .select("category, place_types")
    .eq("id", restaurantId)
    .single();
  if (restErr || !rest) throw new Error(`Restaurant not found: ${restErr?.message}`);

  const placeTypes = getPlaceTypes(rest);

  const { data: visits, error: visitsErr } = await supabase
    .from("restaurant_visits")
    .select("visited_on, food, drinks, dessert, value, service, ambiance, vegan_options")
    .eq("restaurant_id", restaurantId);
  if (visitsErr) throw new Error(`Visit fetch failed: ${visitsErr.message}`);

  const list = visits ?? [];
  const visit_count = list.length;

  let update: Record<string, unknown> = { visit_count };

  if (visit_count > 0) {
    const agg = weightedMeanRatings(list, placeTypes);
    // Find most recent visited_on for the last_visited cache.
    const latest = list
      .map((v) => v.visited_on)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1) ?? null;
    update = {
      ...update,
      food: agg.food,
      drinks: agg.drinks,
      dessert: agg.dessert,
      value: agg.value,
      service: agg.service,
      ambiance: agg.ambiance,
      vegan_options: agg.vegan_options,
      // The schema requires overall to be non-null. Fall back to the existing
      // value if we somehow can't compute one (e.g., all-null ratings).
      ...(agg.overall !== null ? { overall: agg.overall } : {}),
      last_visited: latest,
    };
  }

  const { error: updErr } = await supabase
    .from("restaurants")
    .update(update)
    .eq("id", restaurantId);
  if (updErr) throw new Error(`Restaurant update failed: ${updErr.message}`);
}

export async function logVisit(restaurantId: number, fd: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();

  const visited_on =
    optionalStr(fd, "visited_on") ?? new Date().toISOString().slice(0, 10);
  const comment = optionalStr(fd, "comment");
  const food = num(fd, "food");
  const drinks = num(fd, "drinks");
  const dessert = num(fd, "dessert");
  const value = num(fd, "value");
  const service = num(fd, "service");
  const ambiance = num(fd, "ambiance");
  const vegan_options = num(fd, "vegan_options");
  const atmosphereUpdate = extractAtmosphereUpdate(fd);

  const { data: rest, error: restErr } = await supabase
    .from("restaurants")
    .select("category, place_types")
    .eq("id", restaurantId)
    .single();
  if (restErr || !rest) throw new Error(`Restaurant not found: ${restErr?.message}`);

  const overall = computeOverallForPlaceTypes(getPlaceTypes(rest), {
    food,
    drinks,
    dessert,
    value,
    service,
    ambiance,
    vegan_options,
  });

  const { error } = await supabase.from("restaurant_visits").insert({
    restaurant_id: restaurantId,
    visited_on,
    comment,
    food,
    drinks,
    dessert,
    value,
    service,
    ambiance,
    vegan_options,
    overall,
  });
  if (error) throw new Error(`Visit insert failed: ${error.message}`);

  await recomputeRestaurantFromVisits(restaurantId);

  if (Object.keys(atmosphereUpdate).length > 0) {
    const { error: atmErr } = await supabase
      .from("restaurants")
      .update(atmosphereUpdate)
      .eq("id", restaurantId);
    if (atmErr) throw new Error(`Atmosphere update failed: ${atmErr.message}`);
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  revalidatePath(`/restaurant/${restaurantId}`);
}

export async function updateVisit(visitId: number, restaurantId: number, fd: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();

  const visited_on = optionalStr(fd, "visited_on");
  const hasComment = fd.has("comment");
  const comment = hasComment ? optionalStr(fd, "comment") : undefined;
  const food = num(fd, "food");
  const drinks = num(fd, "drinks");
  const dessert = num(fd, "dessert");
  const value = num(fd, "value");
  const service = num(fd, "service");
  const ambiance = num(fd, "ambiance");
  const vegan_options = num(fd, "vegan_options");
  const atmosphereUpdate = extractAtmosphereUpdate(fd);

  const { data: rest, error: restErr } = await supabase
    .from("restaurants")
    .select("category, place_types")
    .eq("id", restaurantId)
    .single();
  if (restErr || !rest) throw new Error(`Restaurant not found: ${restErr?.message}`);

  const overall = computeOverallForPlaceTypes(getPlaceTypes(rest), {
    food,
    drinks,
    dessert,
    value,
    service,
    ambiance,
    vegan_options,
  });

  const updatePayload: Record<string, unknown> = {
    food,
    drinks,
    dessert,
    value,
    service,
    ambiance,
    vegan_options,
    overall,
  };
  if (visited_on !== null) updatePayload.visited_on = visited_on;
  if (hasComment) updatePayload.comment = comment;

  const { error } = await supabase
    .from("restaurant_visits")
    .update(updatePayload)
    .eq("id", visitId)
    .eq("restaurant_id", restaurantId);
  if (error) throw new Error(`Visit update failed: ${error.message}`);

  await recomputeRestaurantFromVisits(restaurantId);

  if (Object.keys(atmosphereUpdate).length > 0) {
    const { error: atmErr } = await supabase
      .from("restaurants")
      .update(atmosphereUpdate)
      .eq("id", restaurantId);
    if (atmErr) throw new Error(`Atmosphere update failed: ${atmErr.message}`);
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  revalidatePath(`/restaurant/${restaurantId}`);
}

export async function recalibrateRestaurantRatings(restaurantId: number, fd: FormData) {
  await assertAdmin();
  const supabase = getServiceClient();

  const food = num(fd, "food");
  const drinks = num(fd, "drinks");
  const dessert = num(fd, "dessert");
  const value = num(fd, "value");
  const service = num(fd, "service");
  const ambiance = num(fd, "ambiance");
  const vegan_options = num(fd, "vegan_options");
  const atmosphereUpdate = extractAtmosphereUpdate(fd);

  const { data: rest, error: restErr } = await supabase
    .from("restaurants")
    .select("category, place_types")
    .eq("id", restaurantId)
    .single();
  if (restErr || !rest) throw new Error(`Restaurant not found: ${restErr?.message}`);

  const overall = computeOverallForPlaceTypes(getPlaceTypes(rest), {
    food,
    drinks,
    dessert,
    value,
    service,
    ambiance,
    vegan_options,
  });
  if (overall === null) {
    throw new Error("At least one rating is required to recalibrate.");
  }

  const { count, error: countErr } = await supabase
    .from("restaurant_visits")
    .select("id", { count: "exact", head: true })
    .eq("restaurant_id", restaurantId);
  if (countErr) throw new Error(`Visit lookup failed: ${countErr.message}`);

  if ((count ?? 0) > 0) {
    const { error: visitsErr } = await supabase
      .from("restaurant_visits")
      .update({ food, drinks, dessert, value, service, ambiance, vegan_options, overall })
      .eq("restaurant_id", restaurantId);
    if (visitsErr) throw new Error(`Visit recalibration failed: ${visitsErr.message}`);
    await recomputeRestaurantFromVisits(restaurantId);
    if (Object.keys(atmosphereUpdate).length > 0) {
      const { error: atmErr } = await supabase
        .from("restaurants")
        .update(atmosphereUpdate)
        .eq("id", restaurantId);
      if (atmErr) throw new Error(`Atmosphere update failed: ${atmErr.message}`);
    }
  } else {
    const { error: restUpdErr } = await supabase
      .from("restaurants")
      .update({
        food,
        drinks,
        dessert,
        value,
        service,
        ambiance,
        vegan_options,
        overall,
        ...atmosphereUpdate,
      })
      .eq("id", restaurantId);
    if (restUpdErr) throw new Error(`Restaurant rating update failed: ${restUpdErr.message}`);
  }

  revalidatePath("/");
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath("/restaurants/suggestions");
  revalidatePath("/map");
  revalidatePath("/admin");
  revalidatePath(`/restaurant/${restaurantId}`);
}

export async function deleteVisit(visitId: number, restaurantId: number) {
  await assertAdmin();
  const supabase = getServiceClient();
  const { error } = await supabase.from("restaurant_visits").delete().eq("id", visitId);
  if (error) throw new Error(`Visit delete failed: ${error.message}`);
  await recomputeRestaurantFromVisits(restaurantId);
  revalidatePath("/restaurants");
  revalidatePath("/restaurants/table");
  revalidatePath(`/restaurant/${restaurantId}`);
}
