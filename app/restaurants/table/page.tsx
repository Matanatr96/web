import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import {
  RESTAURANT_SELECT,
  isRatedRestaurant,
  mapRestaurantRow,
} from "@/lib/restaurants-query";
import RestaurantsTable from "@/components/restaurants-table";

export const dynamic = "force-dynamic";

export default async function RestaurantsTablePage() {
  const { data, error } = await getSupabase()
    .from("restaurants")
    .select(RESTAURANT_SELECT)
    .order("overall", { ascending: false });

  if (error) {
    return (
      <div className="text-red-600">
        Failed to load restaurants: {error.message}
      </div>
    );
  }

  const allRestaurants = (data ?? []).map(mapRestaurantRow);
  const ratedCount = allRestaurants.filter(isRatedRestaurant).length;

  return (
    <div>
      <nav className="text-sm text-stone-500 mb-4 flex gap-3">
        <Link href="/restaurants" className="hover:underline">
          ← Restaurants
        </Link>
        <span>·</span>
        <Link href="/map" className="hover:underline">
          Map
        </Link>
      </nav>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">All places</h1>
        <p className="text-sm text-stone-500 mt-1">
          {ratedCount} places rated across Restaurant, Cafe, Bar, and Dessert lenses.
        </p>
      </div>
      <RestaurantsTable restaurants={allRestaurants} defaultStatus="rated" />
    </div>
  );
}
