import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { matchCuisineFromGoogleType } from "@/lib/restaurants-query";
import { CUISINES } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_RADIUS_M = 65;
const MIN_RADIUS_M = 15;
const MAX_RADIUS_M = 250;
const DEFAULT_MAX_RESULTS = 5;
const MAX_RESULTS_LIMIT = 8;

/** Standard Google Places API v1 Table A food & drink venue types. */
export const NEARBY_FOOD_PLACE_TYPES = [
  "restaurant",
  "cafe",
  "bakery",
  "bar",
  "coffee_shop",
  "ice_cream_shop",
  "dessert_shop",
  "tea_house",
  "pub",
  "wine_bar",
  "sandwich_shop",
  "fast_food_restaurant",
] as const;

export type NearbyPlacePick = {
  placeId: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  googleType?: string;
  googleTypeRaw?: string;
  matchedCuisine: string | null;
  distanceMeters: number;
};

type PlacesV1NearbyResult = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: Array<{ longText?: string; types?: string[] }>;
  primaryTypeDisplayName?: { text?: string };
  primaryType?: string;
  businessStatus?: string;
};

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(6_371_008.8 * c);
}

/**
 * Admin-gated Google Places Nearby Search endpoint for automatic iPhone visit
 * detection. Given a `(lat, lng)` from CoreLocation `CLVisit`, returns the
 * closest operational restaurants, cafes, bakeries, dessert shops, and bars
 * with exact Google `placeId`, city, coordinates, and auto-matched cuisine.
 */
export async function POST(req: Request) {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const body = (await req.json().catch(() => null)) as {
      lat?: number;
      lng?: number;
      radius_m?: number;
      max_results?: number;
    } | null;

    const lat = typeof body?.lat === "number" ? body.lat : NaN;
    const lng = typeof body?.lng === "number" ? body.lng : NaN;
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return NextResponse.json({ error: "Valid lat and lng are required." }, { status: 400 });
    }

    const rawRadius = typeof body?.radius_m === "number" && Number.isFinite(body.radius_m)
      ? body.radius_m
      : DEFAULT_RADIUS_M;
    const radiusM = Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, rawRadius));

    const rawMax = typeof body?.max_results === "number" && Number.isFinite(body.max_results)
      ? Math.round(body.max_results)
      : DEFAULT_MAX_RESULTS;
    const maxResultCount = Math.min(MAX_RESULTS_LIMIT, Math.max(1, rawMax));

    const apiKey =
      process.env.GOOGLE_MAPS_SERVER_KEY ?? process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "Places API not configured" }, { status: 500 });
    }

    const { data: cuisineRows } = await getSupabase()
      .from("cuisines")
      .select("name")
      .order("name");
    const cuisineList =
      cuisineRows && cuisineRows.length > 0
        ? cuisineRows.map((c: { name: string }) => c.name)
        : CUISINES;

    const fields = [
      "places.id",
      "places.displayName",
      "places.formattedAddress",
      "places.location",
      "places.addressComponents",
      "places.primaryTypeDisplayName",
      "places.primaryType",
      "places.businessStatus",
    ].join(",");

    const resp = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": fields,
      },
      body: JSON.stringify({
        includedTypes: [...NEARBY_FOOD_PLACE_TYPES],
        maxResultCount,
        rankPreference: "DISTANCE",
        locationRestriction: {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: radiusM,
          },
        },
      }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      return NextResponse.json(
        { error: `Places API error: ${resp.status} ${text}` },
        { status: 502 },
      );
    }

    const payload = (await resp.json()) as { places?: PlacesV1NearbyResult[] };
    const places = payload.places ?? [];

    const results: NearbyPlacePick[] = places
      .filter(
        (p): p is PlacesV1NearbyResult & { id: string } =>
          Boolean(p.id) && (!p.businessStatus || p.businessStatus === "OPERATIONAL"),
      )
      .map((p) => {
        const components = p.addressComponents ?? [];
        const cityComp =
          components.find((c) => c.types?.includes("locality")) ??
          components.find((c) => c.types?.includes("postal_town")) ??
          components.find((c) => c.types?.includes("sublocality")) ??
          components.find((c) => c.types?.includes("administrative_area_level_2"));

        const googleType = p.primaryTypeDisplayName?.text ?? undefined;
        const googleTypeRaw = p.primaryType ?? undefined;
        const matchedCuisine = matchCuisineFromGoogleType(
          googleType,
          googleTypeRaw,
          cuisineList,
        );
        const placeLat = p.location?.latitude ?? lat;
        const placeLng = p.location?.longitude ?? lng;

        return {
          placeId: p.id,
          name: p.displayName?.text ?? "",
          address: p.formattedAddress ?? "",
          city: cityComp?.longText ?? "",
          lat: placeLat,
          lng: placeLng,
          googleType,
          googleTypeRaw,
          matchedCuisine,
          distanceMeters: haversineMeters(lat, lng, placeLat, placeLng),
        };
      })
      .filter((p) => p.name.length > 0)
      .sort((a, b) => a.distanceMeters - b.distanceMeters);

    return NextResponse.json({ results });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("places-nearby error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
