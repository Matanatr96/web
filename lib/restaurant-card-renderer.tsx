import { ImageResponse } from "next/og";
import type { Restaurant } from "@/lib/types";
import { isRatedRestaurant } from "@/lib/restaurants-query";
import { fmt, getPlaceTypes } from "@/lib/utils";
import { getSiteDisplayHost } from "@/lib/site-url";
import {
  CARD_DIMENSIONS,
  preparePhotoDataUri,
  ratingBadgePalette,
  ratingHexColor,
  selectCardExcerpt,
  type CardFormat,
} from "@/lib/restaurant-card";

type FontSpec = {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 600 | 700;
  style: "normal";
};

let cachedFontsPromise: Promise<FontSpec[] | undefined> | null = null;

async function fetchGoogleFontWeight(weight: 400 | 600 | 700): Promise<FontSpec | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    // Plain Node fetch (without modern WOFF2-preferring browser UA) gets TTF URLs
    // from Google Fonts CSS, which Satori decodes directly.
    const cssRes = await fetch(
      `https://fonts.googleapis.com/css2?family=Inter:wght@${weight}&display=swap`,
      { signal: controller.signal },
    );
    if (!cssRes.ok) return null;
    const css = await cssRes.text();
    const match = css.match(/src:\s*url\(([^)]+)\)\s*format\(['"](truetype|opentype|woff)['"]\)/i);
    if (!match) return null;
    const fontRes = await fetch(match[1], { signal: controller.signal });
    if (!fontRes.ok) return null;
    const data = await fontRes.arrayBuffer();
    if (data.byteLength === 0) return null;
    return { name: "Inter", data, weight, style: "normal" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load Inter (400 / 600 / 700) once per server process for crisp typography.
 * Falls back gracefully to Next.js's bundled Noto Sans if offline.
 */
function loadCardFonts(): Promise<FontSpec[] | undefined> {
  if (!cachedFontsPromise) {
    cachedFontsPromise = Promise.all([
      fetchGoogleFontWeight(400),
      fetchGoogleFontWeight(600),
      fetchGoogleFontWeight(700),
    ])
      .then((results) => {
        const valid = results.filter((f): f is FontSpec => f !== null);
        if (valid.length === 0) {
          cachedFontsPromise = null;
          return undefined;
        }
        return valid;
      })
      .catch(() => {
        cachedFontsPromise = null;
        return undefined;
      });
  }
  return cachedFontsPromise;
}

export type RenderRestaurantCardOptions = {
  format: CardFormat;
  photoIndex?: number | null;
  latestVisitComment?: string | null;
  siteHost?: string;
};

type SubScoreItem = { label: string; value: number | null };

function buildSubScores(r: Restaurant): SubScoreItem[] {
  const all: SubScoreItem[] = [
    { label: "Food", value: r.food },
    { label: "Drinks", value: r.drinks },
    { label: "Dessert", value: r.dessert },
    { label: "Vibe", value: r.ambiance },
    { label: "Vegan", value: r.vegan_options },
    { label: "Value", value: r.value },
    { label: "Service", value: r.service },
  ];
  const rated = all.filter((s) => s.value !== null);
  if (rated.length > 0) {
    return rated.slice(0, 5);
  }
  return [
    { label: "Food", value: r.food },
    { label: "Value", value: r.value },
    { label: "Service", value: r.service },
    { label: "Vibe", value: r.ambiance },
    { label: "Vegan", value: r.vegan_options },
  ];
}

function buildSubtitle(r: Restaurant): string {
  const parts: string[] = [r.city];
  if (r.cuisines.length > 0) {
    parts.push(r.cuisines.slice(0, 3).join(", "));
  }
  const types = getPlaceTypes(r);
  if (types.length > 0) {
    parts.push(types.join(" / "));
  }
  if (r.sound_level) {
    parts.push(r.sound_level);
  }
  return parts.filter(Boolean).join(" · ");
}

function titleFontSize(name: string, sizes: [number, number, number]): number {
  if (name.length <= 20) return sizes[0];
  if (name.length <= 34) return sizes[1];
  return sizes[2];
}

/**
 * Render a restaurant share card (`"card"` 1080×1350 or `"og"` 1200×630)
 * as a PNG `ImageResponse` using Next.js `next/og`.
 */
export async function renderRestaurantCard(
  restaurant: Restaurant,
  options: RenderRestaurantCardOptions,
): Promise<ImageResponse> {
  const { format, latestVisitComment } = options;
  const dims = CARD_DIMENSIONS[format];
  const host = options.siteHost || getSiteDisplayHost();
  const shortUrl = `${host}/restaurant/${restaurant.id}`;
  const rated = isRatedRestaurant(restaurant);
  const subScores = buildSubScores(restaurant);
  const subtitle = buildSubtitle(restaurant);
  const badge = ratingBadgePalette(rated ? restaurant.overall : null);

  const photos = restaurant.photos ?? [];
  const selectedPhotoUrl =
    options.photoIndex !== null &&
    options.photoIndex !== undefined &&
    options.photoIndex >= 0 &&
    options.photoIndex < photos.length
      ? photos[options.photoIndex]
      : null;

  const photoCrop =
    format === "og"
      ? { width: 460, height: 558 }
      : { width: 984, height: 590 };

  const [photoDataUri, fonts] = await Promise.all([
    selectedPhotoUrl
      ? preparePhotoDataUri(selectedPhotoUrl, photoCrop.width, photoCrop.height)
      : Promise.resolve(null),
    loadCardFonts(),
  ]);

  const fontFamily = fonts ? "Inter, sans-serif" : "sans-serif";
  const excerptMax =
    format === "og"
      ? photoDataUri
        ? 115
        : 175
      : photoDataUri
        ? 185
        : 320;
  const excerpt = selectCardExcerpt(restaurant.note, latestVisitComment, excerptMax);

  const element =
    format === "og"
      ? buildOgElement({
          restaurant,
          rated,
          badge,
          subScores,
          subtitle,
          excerpt,
          shortUrl,
          photoDataUri,
          fontFamily,
        })
      : buildPortraitElement({
          restaurant,
          rated,
          badge,
          subScores,
          subtitle,
          excerpt,
          shortUrl,
          photoDataUri,
          fontFamily,
        });

  return new ImageResponse(element, {
    width: dims.width,
    height: dims.height,
    fonts,
  });
}

type LayoutProps = {
  restaurant: Restaurant;
  rated: boolean;
  badge: { text: string; bg: string; border: string };
  subScores: SubScoreItem[];
  subtitle: string;
  excerpt: string | null;
  shortUrl: string;
  photoDataUri: string | null;
  fontFamily: string;
};

function buildOgElement({
  restaurant,
  rated,
  badge,
  subScores,
  subtitle,
  excerpt,
  shortUrl,
  photoDataUri,
  fontFamily,
}: LayoutProps) {
  const visitsLabel =
    restaurant.visit_count > 0
      ? `${restaurant.visit_count} visit${restaurant.visit_count === 1 ? "" : "s"}`
      : null;

  if (photoDataUri) {
    const nameSize = titleFontSize(restaurant.name, [50, 42, 36]);
    return (
      <div
        style={{
          display: "flex",
          width: "1200px",
          height: "630px",
          backgroundColor: "#fafaf9",
          color: "#1c1917",
          fontFamily,
          padding: "36px",
          gap: "36px",
        }}
      >
        {/* Left editorial column */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            flex: 1,
            minWidth: 0,
            padding: "8px 0 6px 8px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div
              style={{
                display: "flex",
                fontSize: "19px",
                fontWeight: 600,
                color: "#78716c",
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                marginBottom: "14px",
              }}
            >
              {subtitle}
            </div>

            <div
              style={{
                display: "flex",
                fontSize: `${nameSize}px`,
                fontWeight: 700,
                lineHeight: 1.08,
                letterSpacing: "-0.025em",
                color: "#1c1917",
                marginBottom: "22px",
              }}
            >
              {restaurant.name}
            </div>

            {/* Score badge row */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "16px",
                marginBottom: "24px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: "6px",
                  backgroundColor: badge.bg,
                  border: `2px solid ${badge.border}`,
                  borderRadius: "14px",
                  padding: "10px 20px",
                }}
              >
                <span
                  style={{
                    fontSize: rated ? "42px" : "26px",
                    fontWeight: 700,
                    color: badge.text,
                    lineHeight: 1,
                  }}
                >
                  {rated ? fmt(restaurant.overall, 2) : "Want to Go"}
                </span>
                {rated && (
                  <span style={{ fontSize: "20px", fontWeight: 600, color: "#78716c" }}>
                    / 10
                  </span>
                )}
              </div>

              {visitsLabel && (
                <div style={{ display: "flex", fontSize: "20px", color: "#78716c" }}>
                  {visitsLabel}
                </div>
              )}
            </div>

            {/* Sub-scores strip */}
            <div
              style={{
                display: "flex",
                gap: "10px",
                marginBottom: excerpt ? "22px" : "0px",
              }}
            >
              {subScores.map((s) => (
                <div
                  key={s.label}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: 1,
                    backgroundColor: "#ffffff",
                    border: "1px solid #e7e5e4",
                    borderRadius: "12px",
                    padding: "10px 12px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      fontSize: "14px",
                      color: "#78716c",
                      marginBottom: "4px",
                    }}
                  >
                    {s.label}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      fontSize: "24px",
                      fontWeight: 700,
                      color: ratingHexColor(s.value),
                    }}
                  >
                    {fmt(s.value)}
                  </div>
                </div>
              ))}
            </div>

            {excerpt && (
              <div
                style={{
                  display: "flex",
                  borderLeft: "4px solid #d6d3d1",
                  paddingLeft: "16px",
                  fontSize: "20px",
                  lineHeight: 1.4,
                  color: "#44403c",
                }}
              >
                “{excerpt}”
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              borderTop: "1px solid #e7e5e4",
              paddingTop: "16px",
              fontSize: "17px",
              color: "#78716c",
            }}
          >
            <div style={{ display: "flex", fontWeight: 600, color: "#44403c" }}>
              Anush Mattapalli
            </div>
            <div style={{ display: "flex" }}>{shortUrl}</div>
          </div>
        </div>

        {/* Right hero photo */}
        <div
          style={{
            display: "flex",
            width: "460px",
            height: "558px",
            borderRadius: "24px",
            overflow: "hidden",
            border: "1px solid #e7e5e4",
            flexShrink: 0,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photoDataUri}
            alt={restaurant.name}
            width={460}
            height={558}
            style={{ width: "460px", height: "558px", objectFit: "cover" }}
          />
        </div>
      </div>
    );
  }

  // Landscape OG layout without photo
  const nameSize = titleFontSize(restaurant.name, [58, 48, 40]);
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "1200px",
        height: "630px",
        backgroundColor: "#fafaf9",
        color: "#1c1917",
        fontFamily,
        padding: "52px 60px 44px",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        {/* Header row: title left, score right */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "32px",
            marginBottom: "34px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                fontSize: "20px",
                fontWeight: 600,
                color: "#78716c",
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                marginBottom: "14px",
              }}
            >
              {subtitle}
            </div>
            <div
              style={{
                display: "flex",
                fontSize: `${nameSize}px`,
                fontWeight: 700,
                lineHeight: 1.08,
                letterSpacing: "-0.025em",
                color: "#1c1917",
              }}
            >
              {restaurant.name}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: badge.bg,
              border: `2px solid ${badge.border}`,
              borderRadius: "20px",
              padding: "18px 28px",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: "6px" }}>
              <span
                style={{
                  fontSize: rated ? "62px" : "30px",
                  fontWeight: 700,
                  color: badge.text,
                  lineHeight: 1,
                }}
              >
                {rated ? fmt(restaurant.overall, 2) : "Want to Go"}
              </span>
              {rated && (
                <span style={{ fontSize: "24px", fontWeight: 600, color: "#78716c" }}>
                  /10
                </span>
              )}
            </div>
            {visitsLabel && (
              <div
                style={{
                  display: "flex",
                  fontSize: "17px",
                  color: "#78716c",
                  marginTop: "8px",
                }}
              >
                {visitsLabel}
              </div>
            )}
          </div>
        </div>

        {/* 5 sub-ratings */}
        <div style={{ display: "flex", gap: "16px", marginBottom: excerpt ? "28px" : "0px" }}>
          {subScores.map((s) => (
            <div
              key={s.label}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                backgroundColor: "#ffffff",
                border: "1px solid #e7e5e4",
                borderRadius: "14px",
                padding: "16px 20px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: "17px",
                  color: "#78716c",
                  marginBottom: "6px",
                }}
              >
                {s.label}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "34px",
                  fontWeight: 700,
                  color: ratingHexColor(s.value),
                }}
              >
                {fmt(s.value)}
              </div>
            </div>
          ))}
        </div>

        {excerpt && (
          <div
            style={{
              display: "flex",
              borderLeft: "4px solid #d6d3d1",
              paddingLeft: "20px",
              fontSize: "23px",
              lineHeight: 1.42,
              color: "#44403c",
            }}
          >
            “{excerpt}”
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #e7e5e4",
          paddingTop: "18px",
          fontSize: "20px",
          color: "#78716c",
        }}
      >
        <div style={{ display: "flex", fontWeight: 600, color: "#44403c" }}>
          Anush Mattapalli · Restaurant Guide
        </div>
        <div style={{ display: "flex" }}>{shortUrl}</div>
      </div>
    </div>
  );
}

function buildPortraitElement({
  restaurant,
  rated,
  badge,
  subScores,
  subtitle,
  excerpt,
  shortUrl,
  photoDataUri,
  fontFamily,
}: LayoutProps) {
  const visitsLabel =
    restaurant.visit_count > 0
      ? `${restaurant.visit_count} visit${restaurant.visit_count === 1 ? "" : "s"}`
      : null;

  if (!photoDataUri) {
    const nameSize = titleFontSize(restaurant.name, [68, 56, 46]);
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "1080px",
          height: "1350px",
          backgroundColor: "#fafaf9",
          color: "#1c1917",
          fontFamily,
          padding: "56px 56px 48px",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          {/* Eyebrow + title + address */}
          <div
            style={{
              display: "flex",
              fontSize: "21px",
              fontWeight: 600,
              color: "#78716c",
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              marginBottom: "16px",
            }}
          >
            {subtitle}
          </div>

          <div
            style={{
              display: "flex",
              fontSize: `${nameSize}px`,
              fontWeight: 700,
              lineHeight: 1.06,
              letterSpacing: "-0.025em",
              color: "#1c1917",
            }}
          >
            {restaurant.name}
          </div>

          {restaurant.address && (
            <div
              style={{
                display: "flex",
                fontSize: "22px",
                color: "#78716c",
                marginTop: "14px",
              }}
            >
              {restaurant.address}
            </div>
          )}

          {/* Overall score hero banner */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: badge.bg,
              border: `2px solid ${badge.border}`,
              borderRadius: "24px",
              padding: "28px 36px",
              marginTop: "40px",
              marginBottom: "32px",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  fontSize: "17px",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "#78716c",
                  marginBottom: "6px",
                }}
              >
                Overall Rating
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
                <span
                  style={{
                    fontSize: rated ? "80px" : "44px",
                    fontWeight: 700,
                    color: badge.text,
                    lineHeight: 1,
                  }}
                >
                  {rated ? fmt(restaurant.overall, 2) : "Want to Go"}
                </span>
                {rated && (
                  <span style={{ fontSize: "28px", fontWeight: 600, color: "#78716c" }}>
                    / 10
                  </span>
                )}
              </div>
            </div>

            {visitsLabel && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                }}
              >
                <div style={{ display: "flex", fontSize: "24px", fontWeight: 600, color: "#44403c" }}>
                  {visitsLabel}
                </div>
                <div style={{ display: "flex", fontSize: "18px", color: "#78716c", marginTop: "4px" }}>
                  {restaurant.city}
                </div>
              </div>
            )}
          </div>

          {/* Score breakdown with progress bars */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: "#ffffff",
              border: "1px solid #e7e5e4",
              borderRadius: "24px",
              padding: "30px 36px",
              gap: "22px",
              marginBottom: excerpt ? "32px" : "0px",
            }}
          >
            {subScores.map((s) => {
              const pct =
                s.value !== null ? Math.max(0, Math.min(100, (s.value / 10) * 100)) : 0;
              const barColor = ratingHexColor(s.value);
              return (
                <div
                  key={s.label}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "24px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      width: "145px",
                      fontSize: "22px",
                      fontWeight: 600,
                      color: "#57534e",
                    }}
                  >
                    {s.label}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flex: 1,
                      height: "14px",
                      backgroundColor: "#f5f5f4",
                      borderRadius: "999px",
                      overflow: "hidden",
                    }}
                  >
                    {pct > 0 && (
                      <div
                        style={{
                          display: "flex",
                          width: `${pct}%`,
                          height: "14px",
                          backgroundColor: barColor,
                          borderRadius: "999px",
                        }}
                      />
                    )}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      width: "64px",
                      fontSize: "26px",
                      fontWeight: 700,
                      color: barColor,
                    }}
                  >
                    {fmt(s.value)}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Note / excerpt box */}
          {excerpt && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                backgroundColor: "#ffffff",
                border: "1px solid #e7e5e4",
                borderRadius: "24px",
                padding: "28px 36px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: "16px",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "#78716c",
                  marginBottom: "12px",
                }}
              >
                Tasting Note
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "26px",
                  lineHeight: 1.45,
                  color: "#292524",
                }}
              >
                “{excerpt}”
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid #e7e5e4",
            paddingTop: "24px",
            fontSize: "21px",
            color: "#78716c",
          }}
        >
          <div style={{ display: "flex", fontWeight: 600, color: "#44403c" }}>
            Anush Mattapalli
          </div>
          <div style={{ display: "flex" }}>{shortUrl}</div>
        </div>
      </div>
    );
  }

  const nameSize = titleFontSize(restaurant.name, [54, 46, 38]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "1080px",
        height: "1350px",
        backgroundColor: "#fafaf9",
        color: "#1c1917",
        fontFamily,
        padding: "48px",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        {/* Hero photo */}
        <div
          style={{
            display: "flex",
            width: "984px",
            height: "590px",
            borderRadius: "28px",
            overflow: "hidden",
            border: "1px solid #e7e5e4",
            marginBottom: "36px",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photoDataUri}
            alt={restaurant.name}
            width={984}
            height={590}
            style={{ width: "984px", height: "590px", objectFit: "cover" }}
          />
        </div>

        {/* Header: eyebrow + title + score badge */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "28px",
            marginBottom: "30px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
            <div
              style={{
                display: "flex",
                fontSize: "21px",
                fontWeight: 600,
                color: "#78716c",
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                marginBottom: "12px",
              }}
            >
              {subtitle}
            </div>
            <div
              style={{
                display: "flex",
                fontSize: `${nameSize}px`,
                fontWeight: 700,
                lineHeight: 1.08,
                letterSpacing: "-0.025em",
                color: "#1c1917",
              }}
            >
              {restaurant.name}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: badge.bg,
              border: `2px solid ${badge.border}`,
              borderRadius: "22px",
              padding: "18px 26px",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
              <span
                style={{
                  fontSize: rated ? "54px" : "28px",
                  fontWeight: 700,
                  color: badge.text,
                  lineHeight: 1,
                }}
              >
                {rated ? fmt(restaurant.overall, 2) : "Want to Go"}
              </span>
              {rated && (
                <span style={{ fontSize: "22px", fontWeight: 600, color: "#78716c" }}>
                  /10
                </span>
              )}
            </div>
            {visitsLabel && (
              <div
                style={{
                  display: "flex",
                  fontSize: "18px",
                  color: "#78716c",
                  marginTop: "6px",
                }}
              >
                {visitsLabel}
              </div>
            )}
          </div>
        </div>

        {/* 5 Sub-scores */}
        <div
          style={{
            display: "flex",
            gap: "14px",
            marginBottom: "30px",
          }}
        >
          {subScores.map((s) => (
            <div
              key={s.label}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                backgroundColor: "#ffffff",
                border: "1px solid #e7e5e4",
                borderRadius: "16px",
                padding: "16px 16px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: "17px",
                  color: "#78716c",
                  marginBottom: "6px",
                }}
              >
                {s.label}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: "32px",
                  fontWeight: 700,
                  color: ratingHexColor(s.value),
                }}
              >
                {fmt(s.value)}
              </div>
            </div>
          ))}
        </div>

        {/* Note / excerpt box */}
        {excerpt && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: "#ffffff",
              border: "1px solid #e7e5e4",
              borderRadius: "20px",
              padding: "24px 28px",
            }}
          >
            <div
              style={{
                display: "flex",
                fontSize: "15px",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                color: "#78716c",
                marginBottom: "10px",
              }}
            >
              Tasting Note
            </div>
            <div
              style={{
                display: "flex",
                fontSize: "24px",
                lineHeight: 1.42,
                color: "#292524",
              }}
            >
              “{excerpt}”
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #e7e5e4",
          paddingTop: "22px",
          fontSize: "21px",
          color: "#78716c",
        }}
      >
        <div style={{ display: "flex", fontWeight: 600, color: "#44403c" }}>
          Anush Mattapalli
        </div>
        <div style={{ display: "flex" }}>{shortUrl}</div>
      </div>
    </div>
  );
}
