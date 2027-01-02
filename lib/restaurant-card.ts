import sharp from "sharp";
import type { Restaurant } from "@/lib/types";
import { isRatedRestaurant } from "@/lib/restaurants-query";
import { fmt } from "@/lib/utils";

export type CardFormat = "card" | "og";

export const CARD_DIMENSIONS: Record<CardFormat, { width: number; height: number }> = {
  card: { width: 1080, height: 1350 },
  og: { width: 1200, height: 630 },
};

/**
 * Parse the requested share-card format query param.
 * Defaults to `"card"` (1080x1350 portrait) unless `"og"` (1200x630 landscape) is requested.
 */
export function parseCardFormat(raw: string | null | undefined): CardFormat {
  if (raw?.toLowerCase() === "og") return "og";
  return "card";
}

/**
 * Parse the requested `photo` query param against a restaurant's photo list.
 * - `"none"` -> `null` (suppress photo even if photos exist)
 * - valid integer index in `[0, photoCount - 1]` -> that index
 * - missing or out-of-range -> `0` when photos exist, else `null`
 */
export function parsePhotoIndex(
  raw: string | null | undefined,
  photoCount: number,
): number | null {
  if (photoCount <= 0) return null;
  if (raw?.toLowerCase() === "none") return null;
  if (raw !== null && raw !== undefined && raw.trim() !== "") {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < photoCount) {
      return parsed;
    }
  }
  return 0;
}

/**
 * Hex color matching `ratingColorClass` (Tailwind emerald -> red scale)
 * for server-rendered OG / share card images.
 */
export function ratingHexColor(n: number | null | undefined): string {
  if (n === null || n === undefined) return "#78716c"; // stone-500
  if (n >= 9) return "#059669"; // emerald-600
  if (n >= 8) return "#10b981"; // emerald-500
  if (n >= 7) return "#65a30d"; // lime-600
  if (n >= 6) return "#d97706"; // amber-600
  if (n >= 5) return "#ea580c"; // orange-600
  return "#dc2626"; // red-600
}

/**
 * Soft tinted surface and border colors for the overall score badge on cards.
 */
export function ratingBadgePalette(n: number | null | undefined): {
  text: string;
  bg: string;
  border: string;
} {
  if (n === null || n === undefined) {
    return { text: "#57534e", bg: "#f5f5f4", border: "#d6d3d1" };
  }
  if (n >= 8) {
    return { text: ratingHexColor(n), bg: "#ecfdf5", border: "#a7f3d0" };
  }
  if (n >= 7) {
    return { text: ratingHexColor(n), bg: "#f7fee7", border: "#bef264" };
  }
  if (n >= 6) {
    return { text: ratingHexColor(n), bg: "#fffbeb", border: "#fde68a" };
  }
  if (n >= 5) {
    return { text: ratingHexColor(n), bg: "#fff7ed", border: "#fed7aa" };
  }
  return { text: ratingHexColor(n), bg: "#fef2f2", border: "#fecaca" };
}

/**
 * Choose a clean, truncated text excerpt for cards and Open Graph descriptions.
 * Prefers the restaurant's primary `note` and falls back to the latest visit comment.
 */
export function selectCardExcerpt(
  note: string | null | undefined,
  latestVisitComment?: string | null,
  maxChars = 150,
): string | null {
  const source = [note, latestVisitComment]
    .map((s) => (s ?? "").replace(/\s+/g, " ").trim())
    .find((s) => s.length > 0);
  if (!source) return null;
  if (source.length <= maxChars) return source;
  const sliced = source.slice(0, maxChars - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[.,;:!?-]+$/, "")}…`;
}

export type RestaurantShareMetadata = {
  title: string;
  description: string;
  shareText: string;
};

/**
 * Build Open Graph title, description, and friend-friendly share text for a restaurant.
 */
export function buildRestaurantShareMetadata(
  restaurant: Pick<
    Restaurant,
    "name" | "city" | "category" | "cuisines" | "overall" | "food" | "value" | "service" | "ambiance" | "vegan_options" | "note" | "visit_count"
  > &
    Partial<Pick<Restaurant, "place_types" | "drinks" | "dessert" | "sound_level" | "vibe_tags">>,
  opts?: { latestVisitComment?: string | null },
): RestaurantShareMetadata {
  const rated = isRatedRestaurant(restaurant);
  const scoreStr = rated ? `${fmt(restaurant.overall, 2)}/10` : "Want to Go";
  const title = `${restaurant.name} — ${scoreStr}`;

  const typeLabel =
    restaurant.place_types && restaurant.place_types.length > 1
      ? restaurant.place_types.join(" / ")
      : restaurant.category;

  const locationParts = [
    restaurant.city,
    restaurant.cuisines.length > 0 ? restaurant.cuisines.join(", ") : null,
    typeLabel,
  ].filter(Boolean);

  const subParts: string[] = [];
  if (rated) {
    if (restaurant.food !== null) subParts.push(`Food ${fmt(restaurant.food)}`);
    if (restaurant.drinks != null) subParts.push(`Drinks ${fmt(restaurant.drinks)}`);
    if (restaurant.dessert != null) subParts.push(`Dessert ${fmt(restaurant.dessert)}`);
    if (restaurant.value !== null) subParts.push(`Value ${fmt(restaurant.value)}`);
    if (restaurant.service !== null) subParts.push(`Service ${fmt(restaurant.service)}`);
    if (restaurant.ambiance !== null) subParts.push(`Ambiance ${fmt(restaurant.ambiance)}`);
  }

  const excerpt = selectCardExcerpt(restaurant.note, opts?.latestVisitComment, 140);

  const descSegments = [
    locationParts.join(" · "),
    subParts.length > 0 ? subParts.join(" · ") : null,
    excerpt ? `"${excerpt}"` : null,
  ].filter(Boolean);

  const description = descSegments.join(" — ");

  const shareLines = [
    `${restaurant.name} (${restaurant.city}) — ${scoreStr}`,
    excerpt ? `"${excerpt}"` : null,
  ].filter(Boolean);

  return {
    title,
    description,
    shareText: shareLines.join("\n"),
  };
}

/**
 * Fetch a remote restaurant photo (typically WebP in Supabase Storage), crop it
 * cleanly to the target card frame with `sharp`, and return a JPEG data URI.
 *
 * Converting to JPEG is required because `next/og` (Satori) does not decode WebP.
 * Returns `null` on fetch/decode failure so card rendering degrades gracefully.
 */
export async function preparePhotoDataUri(
  photoUrl: string,
  width: number,
  height: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (!/^https?:\/\//i.test(photoUrl)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetchImpl(photoUrl, {
      signal: controller.signal,
      cache: "force-cache",
    });
    if (!res.ok) return null;
    const raw = Buffer.from(await res.arrayBuffer());
    if (raw.length === 0) return null;
    const jpeg = await sharp(raw)
      .rotate()
      .resize({ width, height, fit: "cover", position: "attention" })
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
