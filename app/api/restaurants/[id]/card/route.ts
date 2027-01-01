import { NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { RESTAURANT_SELECT, mapRestaurantRow } from "@/lib/restaurants-query";
import { parseCardFormat, parsePhotoIndex } from "@/lib/restaurant-card";
import { renderRestaurantCard } from "@/lib/restaurant-card-renderer";
import { getSiteDisplayHost } from "@/lib/site-url";
import { slugify } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Public PNG card endpoint for sharing a restaurant on web or iOS.
 *
 * Query parameters:
 * - `format`: `"card"` (default, 1080×1350 portrait) or `"og"` (1200×630 landscape)
 * - `photo`: zero-based photo index (default `0`) or `"none"` to render without a photo
 * - `download`: `"1"` to include `Content-Disposition: attachment`
 */
export async function GET(req: Request, context: RouteContext) {
  const { id } = await context.params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return NextResponse.json({ error: "Invalid restaurant id" }, { status: 400 });
  }

  const supabase = getSupabase();
  const [restRes, visitRes] = await Promise.all([
    supabase
      .from("restaurants")
      .select(RESTAURANT_SELECT)
      .eq("id", numericId)
      .single(),
    supabase
      .from("restaurant_visits")
      .select("comment")
      .eq("restaurant_id", numericId)
      .not("comment", "is", null)
      .order("visited_on", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1),
  ]);

  if (restRes.error || !restRes.data) {
    return NextResponse.json({ error: "Restaurant not found" }, { status: 404 });
  }

  const restaurant = mapRestaurantRow(restRes.data);
  const latestVisitComment =
    (visitRes.data?.[0]?.comment as string | null | undefined) ?? null;

  const url = new URL(req.url);
  const format = parseCardFormat(url.searchParams.get("format"));
  const photoIndex = parsePhotoIndex(
    url.searchParams.get("photo"),
    restaurant.photos?.length ?? 0,
  );
  const wantsDownload = url.searchParams.get("download") === "1";

  const reqHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const siteHost = reqHost
    ? reqHost.replace(/^www\./i, "")
    : getSiteDisplayHost();

  const response = await renderRestaurantCard(restaurant, {
    format,
    photoIndex,
    latestVisitComment,
    siteHost,
  });

  response.headers.set(
    "Cache-Control",
    "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
  );
  if (wantsDownload) {
    const slug = slugify(restaurant.name) || `restaurant-${restaurant.id}`;
    response.headers.set(
      "Content-Disposition",
      `attachment; filename="${slug}-${format}.png"`,
    );
  }
  return response;
}
