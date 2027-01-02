import Link from "next/link";

export default function RestaurantsPage() {
  return (
    <div className="max-w-5xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">Restaurants</h1>
        <p className="mt-1 text-sm text-stone-500">
          Restaurants, cafes, bars, desserts, maps, and recommendations.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
        <Link
          href="/restaurants/table"
          className="flex flex-col gap-1 rounded-lg border border-stone-200 dark:border-stone-800 p-5 hover:bg-stone-50 dark:hover:bg-stone-900 transition"
        >
          <span className="font-semibold">Rankings Table</span>
          <span className="text-sm text-stone-500">
            Browse by Restaurant, Cafe, Bar, or Dessert lens
          </span>
        </Link>

        <Link
          href="/map"
          className="flex flex-col gap-1 rounded-lg border border-stone-200 dark:border-stone-800 p-5 hover:bg-stone-50 dark:hover:bg-stone-900 transition"
        >
          <span className="font-semibold">Map</span>
          <span className="text-sm text-stone-500">Browse spots on an interactive map</span>
        </Link>

        <Link
          href="/restaurants/suggestions"
          className="flex flex-col gap-1 rounded-lg border border-stone-200 dark:border-stone-800 p-5 hover:bg-stone-50 dark:hover:bg-stone-900 transition"
        >
          <span className="font-semibold">Suggestions</span>
          <span className="text-sm text-stone-500">Answer a few questions, get a pick</span>
        </Link>

        <Link
          href="/restaurants/receipt"
          className="flex flex-col gap-1 rounded-lg border border-stone-200 dark:border-stone-800 p-5 hover:bg-stone-50 dark:hover:bg-stone-900 transition"
        >
          <span className="font-semibold">Split a Receipt</span>
          <span className="text-sm text-stone-500">
            Snap a receipt, split items, see who owes what
          </span>
        </Link>
      </div>
    </div>
  );
}
