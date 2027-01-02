import { describe, it, expect, vi, beforeEach } from "vitest";
import sharp from "sharp";
import {
  buildRestaurantUrl,
  getSiteDisplayHost,
  getSiteUrl,
  normalizeSiteUrl,
} from "@/lib/site-url";
import {
  buildRestaurantShareMetadata,
  parseCardFormat,
  parsePhotoIndex,
  preparePhotoDataUri,
  ratingBadgePalette,
  ratingHexColor,
  selectCardExcerpt,
} from "@/lib/restaurant-card";
import type { Restaurant } from "@/lib/types";

const supabaseFromMock = vi.fn();

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (...args: unknown[]) => supabaseFromMock(...args),
  }),
}));

import { GET as getCardRoute } from "@/app/api/restaurants/[id]/card/route";

const SAMPLE_RESTAURANT: Restaurant = {
  id: 42,
  name: "Burma Superstar",
  city: "San Francisco",
  category: "Food",
  place_types: ["Restaurant"],
  cuisines: ["Burmese", "Asian"],
  overall: 8.85,
  food: 9.0,
  drinks: null,
  dessert: null,
  value: 8.2,
  service: 8.5,
  ambiance: 8.0,
  vegan_options: 8.5,
  sound_level: "Lively",
  vibe_tags: ["Group Hang"],
  note: "Tea leaf salad is mandatory. Samusa soup and rainbow salad are consistently great.",
  last_visited: "2026-10-12",
  address: "309 Clement St, San Francisco, CA",
  lat: 37.7828,
  lng: -122.4626,
  place_id: "ChIJexample",
  photos: ["https://cdn.example/burma-1.webp", "https://cdn.example/burma-2.webp"],
  visit_count: 3,
  created_at: "2025-01-01T00:00:00Z",
  updated_at: "2026-10-12T00:00:00Z",
};

describe("site-url helpers", () => {
  it("normalizes origins with and without schemes", () => {
    expect(normalizeSiteUrl("anush.dev/")).toBe("https://anush.dev");
    expect(normalizeSiteUrl("https://anush.dev///")).toBe("https://anush.dev");
    expect(normalizeSiteUrl("localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeSiteUrl("")).toBe("http://localhost:3000");
  });

  it("resolves env precedence NEXT_PUBLIC_SITE_URL > VERCEL_PROJECT_PRODUCTION_URL > VERCEL_URL", () => {
    expect(
      getSiteUrl({
        NEXT_PUBLIC_SITE_URL: "https://custom.example.com",
        VERCEL_PROJECT_PRODUCTION_URL: "prod.vercel.app",
        VERCEL_URL: "preview.vercel.app",
      }),
    ).toBe("https://custom.example.com");

    expect(
      getSiteUrl({
        VERCEL_PROJECT_PRODUCTION_URL: "prod.vercel.app",
        VERCEL_URL: "preview.vercel.app",
      }),
    ).toBe("https://prod.vercel.app");

    expect(
      getSiteUrl({
        VERCEL_URL: "preview-123.vercel.app",
      }),
    ).toBe("https://preview-123.vercel.app");

    expect(getSiteUrl({})).toBe("http://localhost:3000");
  });

  it("formats display host and restaurant URL", () => {
    expect(getSiteDisplayHost("https://www.anush.dev/")).toBe("anush.dev");
    expect(buildRestaurantUrl(42, "https://anush.dev/")).toBe(
      "https://anush.dev/restaurant/42",
    );
  });
});

describe("restaurant-card helpers", () => {
  it("parses format and photo query params safely", () => {
    expect(parseCardFormat("og")).toBe("og");
    expect(parseCardFormat("OG")).toBe("og");
    expect(parseCardFormat("card")).toBe("card");
    expect(parseCardFormat("unknown")).toBe("card");
    expect(parseCardFormat(null)).toBe("card");

    expect(parsePhotoIndex(null, 2)).toBe(0);
    expect(parsePhotoIndex("1", 2)).toBe(1);
    expect(parsePhotoIndex("99", 2)).toBe(0);
    expect(parsePhotoIndex("-1", 2)).toBe(0);
    expect(parsePhotoIndex("none", 2)).toBeNull();
    expect(parsePhotoIndex("0", 0)).toBeNull();
  });

  it("maps scores to expected hex colors and badge palettes", () => {
    expect(ratingHexColor(9.4)).toBe("#059669");
    expect(ratingHexColor(8.2)).toBe("#10b981");
    expect(ratingHexColor(7.1)).toBe("#65a30d");
    expect(ratingHexColor(6.0)).toBe("#d97706");
    expect(ratingHexColor(5.5)).toBe("#ea580c");
    expect(ratingHexColor(4.2)).toBe("#dc2626");
    expect(ratingHexColor(null)).toBe("#78716c");

    expect(ratingBadgePalette(8.9).bg).toBe("#ecfdf5");
    expect(ratingBadgePalette(null).bg).toBe("#f5f5f4");
  });

  it("builds excerpts preferring note, falling back to latest visit comment, and truncating cleanly", () => {
    expect(selectCardExcerpt("Great noodles\nwith chili oil", "Visit comment", 100)).toBe(
      "Great noodles with chili oil",
    );
    expect(selectCardExcerpt("   ", "Loved the patio seating.", 100)).toBe(
      "Loved the patio seating.",
    );
    expect(selectCardExcerpt(null, null, 100)).toBeNull();

    const long = "word ".repeat(40).trim();
    const truncated = selectCardExcerpt(long, null, 45);
    expect(truncated).not.toBeNull();
    expect(truncated!.length).toBeLessThanOrEqual(45);
    expect(truncated!.endsWith("…")).toBe(true);
  });

  it("builds share metadata for rated and unrated Want to Go restaurants", () => {
    const rated = buildRestaurantShareMetadata(SAMPLE_RESTAURANT);
    expect(rated.title).toBe("Burma Superstar — 8.85/10");
    expect(rated.description).toContain("San Francisco · Burmese, Asian · Food");
    expect(rated.description).toContain("Food 9.0");
    expect(rated.shareText).toContain("Burma Superstar (San Francisco) — 8.85/10");

    const unrated = buildRestaurantShareMetadata({
      ...SAMPLE_RESTAURANT,
      overall: 0,
      food: null,
      value: null,
      service: null,
      ambiance: null,
      vegan_options: null,
      note: null,
    });
    expect(unrated.title).toBe("Burma Superstar — Want to Go");
    expect(unrated.description).not.toContain("0.00");
    expect(unrated.shareText).toBe("Burma Superstar (San Francisco) — Want to Go");
  });

  it("converts a fetched WebP photo into a cropped JPEG data URI for next/og", async () => {
    const webpBuf = await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: { r: 220, g: 120, b: 60 },
      },
    })
      .webp()
      .toBuffer();

    const fakeFetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(webpBuf), {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      }),
    );

    const dataUri = await preparePhotoDataUri(
      "https://cdn.example/dish.webp",
      120,
      80,
      fakeFetch as unknown as typeof fetch,
    );
    expect(dataUri).not.toBeNull();
    expect(dataUri!.startsWith("data:image/jpeg;base64,")).toBe(true);

    // Rejects non-http URLs safely
    expect(
      await preparePhotoDataUri("file:///etc/passwd", 120, 80, fakeFetch as unknown as typeof fetch),
    ).toBeNull();
  });
});

describe("GET /api/restaurants/[id]/card", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockSupabaseRestaurant(row: unknown | null, comment: string | null = null) {
    supabaseFromMock.mockImplementation((table: string) => {
      if (table === "restaurants") {
        return {
          select: () => ({
            eq: () => ({
              single: async () =>
                row ? { data: row, error: null } : { data: null, error: { message: "Not found" } },
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            not: () => ({
              order: () => ({
                order: () => ({
                  limit: async () => ({
                    data: comment ? [{ comment }] : [],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        }),
      };
    });
  }

  it("returns 400 for non-numeric restaurant id", async () => {
    const res = await getCardRoute(new Request("http://localhost/api/restaurants/abc/card"), {
      params: Promise.resolve({ id: "abc" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when restaurant does not exist", async () => {
    mockSupabaseRestaurant(null);
    const res = await getCardRoute(new Request("http://localhost/api/restaurants/999/card"), {
      params: Promise.resolve({ id: "999" }),
    });
    expect(res.status).toBe(404);
  });

  it("renders a PNG card with cache and optional download headers", async () => {
    const { cuisines, ...rest } = SAMPLE_RESTAURANT;
    mockSupabaseRestaurant({
      ...rest,
      photos: [],
      restaurant_cuisines: cuisines.map((cuisine_name) => ({ cuisine_name })),
    });

    const res = await getCardRoute(
      new Request("https://anush.dev/api/restaurants/42/card?format=og&download=1", {
        headers: { host: "anush.dev" },
      }),
      { params: Promise.resolve({ id: "42" }) },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    expect(res.headers.get("cache-control")).toContain("public");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="burma-superstar-og.png"',
    );

    const bytes = new Uint8Array(await res.arrayBuffer());
    // PNG magic header: 89 50 4E 47
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);
  });
});
