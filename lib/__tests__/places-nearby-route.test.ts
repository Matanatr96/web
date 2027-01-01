import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const isAdminMock = vi.fn();
const supabaseFromMock = vi.fn();

vi.mock("@/lib/auth", () => ({
  isAdmin: () => isAdminMock(),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (...args: unknown[]) => supabaseFromMock(...args),
  }),
}));

import { POST } from "@/app/api/restaurants/places-nearby/route";

describe("POST /api/restaurants/places-nearby", () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GOOGLE_MAPS_SERVER_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    isAdminMock.mockResolvedValue(true);
    process.env.GOOGLE_MAPS_SERVER_KEY = "test-key";
    supabaseFromMock.mockReturnValue({
      select: () => ({
        order: async () => ({
          data: [{ name: "Burmese" }, { name: "Thai" }, { name: "Bakery" }],
        }),
      }),
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GOOGLE_MAPS_SERVER_KEY;
    else process.env.GOOGLE_MAPS_SERVER_KEY = originalKey;
  });

  it("rejects non-admin callers with 403", async () => {
    isAdminMock.mockResolvedValue(false);
    const resp = await POST(
      new Request("http://localhost/api/restaurants/places-nearby", {
        method: "POST",
        body: JSON.stringify({ lat: 37.78, lng: -122.46 }),
      }),
    );
    expect(resp.status).toBe(403);
  });

  it("rejects invalid coordinates with 400", async () => {
    const resp = await POST(
      new Request("http://localhost/api/restaurants/places-nearby", {
        method: "POST",
        body: JSON.stringify({ lat: 200, lng: -122.46 }),
      }),
    );
    expect(resp.status).toBe(400);
  });

  it("queries Google Places Nearby Search, filters closed spots, and sorts by distance", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        places: [
          {
            id: "place-far",
            displayName: { text: "Tartine Bakery" },
            formattedAddress: "600 Guerrero St, San Francisco, CA",
            location: { latitude: 37.7614, longitude: -122.4241 },
            addressComponents: [{ longText: "San Francisco", types: ["locality"] }],
            primaryTypeDisplayName: { text: "Bakery" },
            primaryType: "bakery",
            businessStatus: "OPERATIONAL",
          },
          {
            id: "place-closed",
            displayName: { text: "Old Closed Spot" },
            location: { latitude: 37.7611, longitude: -122.4240 },
            businessStatus: "CLOSED_PERMANENTLY",
          },
          {
            id: "place-close",
            displayName: { text: "Burmese Kitchen" },
            formattedAddress: "598 Guerrero St, San Francisco, CA",
            location: { latitude: 37.76115, longitude: -122.42405 },
            addressComponents: [{ longText: "San Francisco", types: ["locality"] }],
            primaryTypeDisplayName: { text: "Burmese Restaurant" },
            primaryType: "burmese_restaurant",
            businessStatus: "OPERATIONAL",
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const resp = await POST(
      new Request("http://localhost/api/restaurants/places-nearby", {
        method: "POST",
        body: JSON.stringify({ lat: 37.7611, lng: -122.4240, radius_m: 60 }),
      }),
    );

    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      results: Array<{ placeId: string; name: string; city: string; matchedCuisine: string | null; distanceMeters: number }>;
    };
    expect(json.results).toHaveLength(2);
    expect(json.results[0].placeId).toBe("place-close");
    expect(json.results[0].city).toBe("San Francisco");
    expect(json.results[0].matchedCuisine).toBe("Burmese");
    expect(json.results[1].placeId).toBe("place-far");
    expect(json.results[0].distanceMeters).toBeLessThan(json.results[1].distanceMeters);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places:searchNearby");
    const sent = JSON.parse(String(init.body)) as { rankPreference: string; locationRestriction: { circle: { radius: number } } };
    expect(sent.rankPreference).toBe("DISTANCE");
    expect(sent.locationRestriction.circle.radius).toBe(60);
  });
});
