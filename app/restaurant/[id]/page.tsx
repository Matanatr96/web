import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import {
  RESTAURANT_SELECT,
  isRatedRestaurant,
  mapRestaurantRow,
} from "@/lib/restaurants-query";
import { buildRestaurantShareMetadata } from "@/lib/restaurant-card";
import {
  computeRestaurantLensScores,
  fmt,
  getPlaceTypes,
  ratingColorClass,
  slugify,
} from "@/lib/utils";
import { computeSelfAverage, perDinerTotals, type ReceiptRow } from "@/lib/restaurant-receipts";
import type { PlaceType, RestaurantVisit } from "@/lib/types";
import { isAdmin } from "@/lib/auth";
import LogVisitButton from "@/components/log-visit-modal";
import ShareRestaurantButton from "@/components/share-restaurant-modal";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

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

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return { title: "Restaurant Not Found · Anush Mattapalli" };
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
    return { title: "Restaurant Not Found · Anush Mattapalli" };
  }

  const r = mapRestaurantRow(restRes.data);
  const latestVisitComment =
    (visitRes.data?.[0]?.comment as string | null | undefined) ?? null;
  const meta = buildRestaurantShareMetadata(r, { latestVisitComment });

  return {
    title: `${meta.title} · Anush Mattapalli`,
    description: meta.description,
    openGraph: {
      title: meta.title,
      description: meta.description,
      type: "website",
      url: `/restaurant/${r.id}`,
    },
    twitter: {
      card: "summary_large_image",
      title: meta.title,
      description: meta.description,
    },
  };
}

export default async function RestaurantDetail({ params }: Props) {
  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isFinite(numericId)) notFound();

  const supabase = getSupabase();
  const admin = await isAdmin();

  const [{ data, error }, { data: visitData }, receiptRes] = await Promise.all([
    supabase
      .from("restaurants")
      .select(RESTAURANT_SELECT)
      .eq("id", numericId)
      .single(),
    supabase
      .from("restaurant_visits")
      .select(
        "id, restaurant_id, visited_on, comment, food, drinks, dessert, value, service, ambiance, vegan_options, overall, created_at",
      )
      .eq("restaurant_id", numericId)
      .order("visited_on", { ascending: false })
      .order("created_at", { ascending: false }),
    admin
      ? supabase
          .from("receipts")
          .select(
            "id, visited_on, subtotal, tax, tip, total, created_at, items:receipt_items(id, name, price, qty, assignments:receipt_item_diners(diner_id, share, diner:diners(name)))",
          )
          .eq("restaurant_id", numericId)
          .order("visited_on", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: null }),
  ]);

  if (error || !data) notFound();
  const r = mapRestaurantRow(data);
  const receipts = admin ? ((receiptRes.data ?? []) as ReceiptRow[]) : [];
  const visits = (visitData ?? []) as RestaurantVisit[];
  const anushSpend = admin ? computeSelfAverage(receipts, "Anush") : null;
  const latestVisitComment = visits.find((v) => v.comment?.trim())?.comment ?? null;
  const shareMeta = buildRestaurantShareMetadata(r, { latestVisitComment });

  const rated = isRatedRestaurant(r);
  const placeTypes = getPlaceTypes(r);
  const lensScoresMap = computeRestaurantLensScores(r);
  const lensEntries = placeTypes
    .map((pt) => ({ type: pt, score: lensScoresMap[pt] ?? null }))
    .filter((entry): entry is { type: PlaceType; score: number } => entry.score !== null);

  const allSubRatings: { label: string; value: number | null }[] = [
    { label: "Food", value: r.food },
    { label: "Drinks", value: r.drinks },
    { label: "Dessert / Pastries", value: r.dessert },
    { label: "Vibe / Ambiance", value: r.ambiance },
    { label: "Vegan Options", value: r.vegan_options },
    { label: "Value for Money", value: r.value },
    { label: "Service", value: r.service },
  ];
  const visibleSubRatings = allSubRatings.filter((row) => row.value !== null);

  return (
    <article>
      <nav className="text-sm text-stone-500 mb-4">
        <Link href="/restaurants/table" className="hover:underline">
          ← All places
        </Link>
      </nav>
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{r.name}</h1>
          <p className="mt-1 text-stone-500 text-sm">
            <Link href={`/city/${slugify(r.city)}`} className="hover:underline">
              {r.city}
            </Link>
            {r.cuisines.length > 0 && (
              <>
                {" · "}
                {r.cuisines.map((c, i) => (
                  <Fragment key={c}>
                    {i > 0 && ", "}
                    <Link href={`/cuisine/${slugify(c)}`} className="hover:underline">
                      {c}
                    </Link>
                  </Fragment>
                ))}
              </>
            )}
          </p>

          {/* Place Type pills + Sound Level + Vibe Tags */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {placeTypes.map((pt) => (
              <span
                key={pt}
                className={`text-xs px-2.5 py-0.5 rounded-full border font-medium ${PLACE_TYPE_BADGE[pt]}`}
              >
                {pt}
              </span>
            ))}
            {r.sound_level && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 font-medium">
                Sound: {r.sound_level}
              </span>
            )}
            {(r.vibe_tags ?? []).map((tag) => (
              <span
                key={tag}
                className="text-xs px-2.5 py-0.5 rounded-full border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-400"
              >
                {tag}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {admin && (
            <Link
              href={`/admin/${r.id}/edit`}
              className="px-3 py-1.5 text-sm rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800"
            >
              Edit
            </Link>
          )}
          <ShareRestaurantButton
            restaurantId={r.id}
            restaurantName={r.name}
            shareTitle={shareMeta.title}
            shareText={shareMeta.shareText}
            photos={r.photos ?? []}
          />
        </div>
      </header>

      <div className="rounded-md border border-stone-200 dark:border-stone-800 p-6 mb-6 bg-white dark:bg-stone-900">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div className="flex items-baseline gap-3">
            {rated ? (
              <>
                <span className="text-sm uppercase tracking-wide text-stone-500">
                  Overall
                </span>
                <span
                  className={`text-4xl font-bold tabular-nums ${ratingColorClass(r.overall)}`}
                >
                  {fmt(r.overall, 2)}
                </span>
                <span className="text-sm text-stone-400">
                  · {r.visit_count ?? 0} visit{(r.visit_count ?? 0) === 1 ? "" : "s"}
                </span>
              </>
            ) : (
              <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200">
                Want to Go
              </span>
            )}
          </div>
          {admin && (
            <LogVisitButton
              restaurantId={r.id}
              restaurantName={r.name}
              placeTypes={placeTypes}
              currentRatings={{
                food: r.food,
                drinks: r.drinks,
                dessert: r.dessert,
                value: r.value,
                service: r.service,
                ambiance: r.ambiance,
                vegan_options: r.vegan_options,
              }}
            />
          )}
        </div>

        {/* Multi-lens score breakdown for hybrid spots */}
        {rated && placeTypes.length > 1 && lensEntries.length > 0 && (
          <div className="mt-4 pt-3 border-t border-stone-100 dark:border-stone-800 flex flex-wrap items-center gap-2">
            <span className="text-xs uppercase tracking-wide text-stone-500 mr-1">
              Lens Scores
            </span>
            {lensEntries.map(({ type, score }) => (
              <span
                key={type}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border ${PLACE_TYPE_BADGE[type]}`}
              >
                <span>{type}</span>
                <span className="font-bold tabular-nums">{fmt(score, 2)}</span>
              </span>
            ))}
          </div>
        )}

        {anushSpend && (
          <div className="mt-3 text-sm text-stone-500">
            Avg spend per visit:{" "}
            <span className="font-medium text-stone-700 dark:text-stone-300 tabular-nums">
              ${anushSpend.avg.toFixed(2)}
            </span>{" "}
            <span className="text-stone-400">
              · {anushSpend.count} receipt{anushSpend.count === 1 ? "" : "s"}
            </span>
          </div>
        )}

        {visibleSubRatings.length > 0 && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-6">
            {visibleSubRatings.map(({ label, value }) => (
              <div
                key={label}
                className="flex items-baseline justify-between border-b border-stone-100 dark:border-stone-800 py-2"
              >
                <dt className="text-sm text-stone-500">{label}</dt>
                <dd
                  className={`text-base font-medium tabular-nums ${ratingColorClass(value)}`}
                >
                  {fmt(value)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {r.photos && r.photos.length > 0 && (
        <div className="mb-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {r.photos.map((url) => (
              <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={r.name}
                  className="w-full aspect-square object-cover rounded-md border border-stone-200 dark:border-stone-800 hover:opacity-90 transition-opacity"
                />
              </a>
            ))}
          </div>
        </div>
      )}

      {visits.length > 0 && (
        <div className="rounded-md border border-stone-200 dark:border-stone-800 p-6 bg-white dark:bg-stone-900 mb-6">
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-3">
            Visit Log
          </h2>
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {visits.map((v) => {
              const visitChips: { label: string; value: number }[] = [];
              if (v.food !== null) visitChips.push({ label: "Food", value: v.food });
              if (v.drinks !== null) visitChips.push({ label: "Drinks", value: v.drinks });
              if (v.dessert !== null) visitChips.push({ label: "Dessert", value: v.dessert });
              if (v.ambiance !== null) visitChips.push({ label: "Vibe", value: v.ambiance });
              if (v.vegan_options !== null)
                visitChips.push({ label: "Vegan", value: v.vegan_options });
              if (v.value !== null) visitChips.push({ label: "Value", value: v.value });
              if (v.service !== null) visitChips.push({ label: "Service", value: v.service });

              return (
                <li key={v.id} className="py-3">
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium tabular-nums">
                      {new Date(v.visited_on + "T00:00:00").toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                    {v.overall !== null && (
                      <span
                        className={`tabular-nums font-medium ${ratingColorClass(v.overall)}`}
                      >
                        {fmt(v.overall, 2)}
                      </span>
                    )}
                  </div>
                  {v.comment && (
                    <p className="text-sm text-stone-600 dark:text-stone-400 mt-1 whitespace-pre-wrap">
                      {v.comment}
                    </p>
                  )}
                  {visitChips.length > 0 && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-xs text-stone-500 tabular-nums">
                      {visitChips.map((chip) => (
                        <span key={chip.label}>
                          {chip.label}{" "}
                          <span className={ratingColorClass(chip.value)}>
                            {fmt(chip.value)}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {admin && receipts.length > 0 && (
        <div className="rounded-md border border-stone-200 dark:border-stone-800 p-6 bg-white dark:bg-stone-900 mb-6">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="text-sm uppercase tracking-wide text-stone-500">Receipts</h2>
            <Link
              href="/restaurants/receipt"
              className="text-xs text-stone-500 hover:underline"
            >
              + new receipt
            </Link>
          </div>
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {receipts.map((rc) => {
              const date = rc.visited_on ?? rc.created_at.slice(0, 10);
              const diners = perDinerTotals(rc);
              const names =
                diners.length > 0
                  ? diners.map((d) => `${d.name} ($${d.total.toFixed(2)})`)
                  : uniqueDinerNames(rc);
              return (
                <li key={rc.id} className="py-2">
                  <Link
                    href={`/restaurants/receipt/${rc.id}`}
                    className="flex items-baseline justify-between text-sm hover:opacity-80 group"
                  >
                    <div>
                      <span className="font-medium tabular-nums group-hover:underline">
                        {date}
                      </span>
                      {names.length > 0 && (
                        <span className="text-stone-500 text-xs">
                          {" "}
                          · {names.join(", ")}
                        </span>
                      )}
                    </div>
                    <span className="tabular-nums text-stone-700 dark:text-stone-300 font-medium">
                      ${Number(rc.total).toFixed(2)} →
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {r.note ? (
        <div className="rounded-md border border-stone-200 dark:border-stone-800 p-6 bg-white dark:bg-stone-900">
          <h2 className="text-sm uppercase tracking-wide text-stone-500 mb-2">Note</h2>
          <p className="text-base leading-relaxed whitespace-pre-wrap">{r.note}</p>
        </div>
      ) : (
        <p className="text-sm text-stone-500 italic">No note for this one.</p>
      )}
    </article>
  );
}

function uniqueDinerNames(rc: ReceiptRow): string[] {
  const set = new Set<string>();
  for (const it of rc.items) {
    for (const a of it.assignments) {
      if (a.diner?.name) set.add(a.diner.name);
    }
  }
  return Array.from(set);
}
