import { notFound } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { RESTAURANT_SELECT, mapRestaurantRow } from "@/lib/restaurants-query";
import { renderRestaurantCard } from "@/lib/restaurant-card-renderer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const alt = "Restaurant rating card";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type Props = { params: Promise<{ id: string }> };

export default async function OpenGraphImage({ params }: Props) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) notFound();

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

  if (restRes.error || !restRes.data) notFound();

  const restaurant = mapRestaurantRow(restRes.data);
  const latestVisitComment =
    (visitRes.data?.[0]?.comment as string | null | undefined) ?? null;

  return renderRestaurantCard(restaurant, {
    format: "og",
    photoIndex: restaurant.photos && restaurant.photos.length > 0 ? 0 : null,
    latestVisitComment,
  });
}
