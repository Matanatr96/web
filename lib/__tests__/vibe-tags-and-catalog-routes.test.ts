import { describe, it, expect, vi, beforeEach } from "vitest";

const isAdminMock = vi.fn<() => Promise<boolean>>();
const supabaseFromMock = vi.fn();
const serviceFromMock = vi.fn();
const revalidatePathMock = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePathMock(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  isAdmin: () => isAdminMock(),
  logIn: vi.fn(),
  logOut: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: (...args: unknown[]) => supabaseFromMock(...args),
  }),
  getServiceClient: () => ({
    from: (...args: unknown[]) => serviceFromMock(...args),
    storage: {
      from: () => ({
        upload: vi.fn(),
        remove: vi.fn(),
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      }),
    },
  }),
}));

import {
  GET as getVibeTags,
  POST as postVibeTag,
  DELETE as deleteVibeTagRoute,
} from "@/app/api/admin/vibe-tags/route";
import { GET as getCatalog } from "@/app/api/restaurants/catalog/route";
import { POST as postPlacesAutocomplete } from "@/app/api/restaurants/places-autocomplete/route";
import { POST as postAdminRestaurants } from "@/app/api/admin/restaurants/route";

describe("/api/admin/vibe-tags", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdminMock.mockResolvedValue(true);
  });

  it("GET returns sorted vibe tags publicly without requiring admin", async () => {
    isAdminMock.mockResolvedValue(false);
    supabaseFromMock.mockReturnValue({
      select: () => ({
        order: async () => ({
          data: [
            { id: 2, name: "Cozy" },
            { id: 1, name: "Study / Work" },
          ],
          error: null,
        }),
      }),
    });

    const res = await getVibeTags();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.vibeTags).toEqual([
      { id: 2, name: "Cozy" },
      { id: 1, name: "Study / Work" },
    ]);
  });

  it("POST rejects unauthenticated callers with 403 and empty names with 400", async () => {
    isAdminMock.mockResolvedValue(false);
    const unauth = await postVibeTag(
      new Request("http://localhost/api/admin/vibe-tags", {
        method: "POST",
        body: JSON.stringify({ name: "Rooftop" }),
      }),
    );
    expect(unauth.status).toBe(403);

    isAdminMock.mockResolvedValue(true);
    const empty = await postVibeTag(
      new Request("http://localhost/api/admin/vibe-tags", {
        method: "POST",
        body: JSON.stringify({ name: "   " }),
      }),
    );
    expect(empty.status).toBe(400);
  });

  it("POST creates a vibe tag and returns 409 on duplicate", async () => {
    serviceFromMock.mockReturnValueOnce({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: 6, name: "Rooftop" }, error: null }),
        }),
      }),
    });

    const ok = await postVibeTag(
      new Request("http://localhost/api/admin/vibe-tags", {
        method: "POST",
        body: JSON.stringify({ name: "Rooftop" }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      ok: true,
      vibeTag: { id: 6, name: "Rooftop" },
      name: "Rooftop",
    });

    serviceFromMock.mockReturnValueOnce({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: null, error: { code: "23505", message: "duplicate" } }),
        }),
      }),
    });
    const dup = await postVibeTag(
      new Request("http://localhost/api/admin/vibe-tags", {
        method: "POST",
        body: JSON.stringify({ name: "Rooftop" }),
      }),
    );
    expect(dup.status).toBe(409);
  });

  it("DELETE removes tag from vibe_tags AND strips it from restaurants.vibe_tags", async () => {
    const updatedPayloads: Array<{ id: number; vibe_tags: string[] }> = [];

    serviceFromMock.mockImplementation((table: string) => {
      if (table === "vibe_tags") {
        return {
          delete: () => ({
            eq: async () => ({ error: null }),
          }),
        };
      }
      if (table === "restaurants") {
        return {
          select: () => ({
            contains: async () => ({
              data: [
                { id: 10, vibe_tags: ["Cozy", "Rooftop"] },
                { id: 11, vibe_tags: ["Rooftop"] },
              ],
              error: null,
            }),
          }),
          update: (payload: { vibe_tags: string[] }) => ({
            eq: async (_col: string, id: number) => {
              updatedPayloads.push({ id, vibe_tags: payload.vibe_tags });
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const res = await deleteVibeTagRoute(
      new Request("http://localhost/api/admin/vibe-tags?name=Rooftop", {
        method: "DELETE",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: "Rooftop" });
    expect(updatedPayloads).toEqual([
      { id: 10, vibe_tags: ["Cozy"] },
      { id: 11, vibe_tags: [] },
    ]);
  });
});

describe("GET /api/restaurants/catalog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns vibeTags and mapped multi-type restaurant fields", async () => {
    supabaseFromMock.mockImplementation((table: string) => {
      if (table === "restaurants") {
        return {
          select: () => ({
            order: async () => ({
              data: [
                {
                  id: 1,
                  name: "Sightglass",
                  city: "San Francisco",
                  category: "Cafe",
                  place_types: ["Cafe"],
                  overall: 8.8,
                  food: null,
                  drinks: 9.0,
                  dessert: null,
                  value: 8.0,
                  service: 8.5,
                  ambiance: 8.8,
                  vegan_options: 8.0,
                  sound_level: "Moderate",
                  vibe_tags: ["Study / Work", "Good Seating"],
                  note: null,
                  last_visited: "2026-06-01",
                  address: null,
                  lat: null,
                  lng: null,
                  place_id: null,
                  photos: null,
                  visit_count: 1,
                  created_at: "2026-06-01T00:00:00Z",
                  updated_at: "2026-06-01T00:00:00Z",
                  restaurant_cuisines: [],
                },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === "cuisines") {
        return {
          select: () => ({
            order: async () => ({ data: [{ id: 1, name: "Pastries" }], error: null }),
          }),
        };
      }
      if (table === "vibe_tags") {
        return {
          select: () => ({
            order: async () => ({
              data: [
                { id: 1, name: "Cozy" },
                { id: 2, name: "Study / Work" },
              ],
              error: null,
            }),
          }),
        };
      }
      if (table === "diners") {
        return {
          select: () => ({
            order: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      if (table === "receipts") {
        return {
          select: () => ({
            order: () => ({
              order: () => ({
                limit: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const res = await getCatalog(new Request("http://localhost/api/restaurants/catalog"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.vibeTags).toEqual([
      { id: 1, name: "Cozy" },
      { id: 2, name: "Study / Work" },
    ]);
    expect(json.restaurants[0]).toMatchObject({
      name: "Sightglass",
      place_types: ["Cafe"],
      drinks: 9.0,
      dessert: null,
      sound_level: "Moderate",
      vibe_tags: ["Study / Work", "Good Seating"],
    });
  });

  it("selects * for visits on ?restaurantId= and normalizes missing pre-migration drinks/dessert to null", async () => {
    let visitsSelectArg = "";
    supabaseFromMock.mockImplementation((table: string) => {
      if (table === "restaurants") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  id: 7,
                  name: "Legacy Bistro",
                  city: "San Francisco",
                  category: "Food",
                  overall: 8.5,
                  food: 8.5,
                  value: 8.0,
                  service: 8.5,
                  ambiance: 8.0,
                  vegan_options: 7.5,
                  note: null,
                  last_visited: "2026-05-01",
                  address: null,
                  lat: null,
                  lng: null,
                  place_id: null,
                  photos: null,
                  visit_count: 1,
                  created_at: "2026-05-01T00:00:00Z",
                  updated_at: "2026-05-01T00:00:00Z",
                  restaurant_cuisines: [{ cuisine_name: "Italian" }],
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "restaurant_visits") {
        return {
          select: (cols: string) => {
            visitsSelectArg = cols;
            return {
              eq: () => ({
                order: () => ({
                  order: async () => ({
                    data: [
                      {
                        id: 101,
                        restaurant_id: 7,
                        visited_on: "2026-05-01",
                        comment: "Great pasta",
                        food: 8.5,
                        value: 8.0,
                        service: 8.5,
                        ambiance: 8.0,
                        vegan_options: 7.5,
                        overall: 8.43,
                        created_at: "2026-05-01T00:00:00Z",
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          },
        };
      }
      if (table === "receipts") {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                order: async () => ({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const res = await getCatalog(
      new Request("http://localhost/api/restaurants/catalog?restaurantId=7"),
    );
    expect(res.status).toBe(200);
    expect(visitsSelectArg).toBe("*");
    const json = await res.json();
    expect(json.visits[0]).toMatchObject({
      id: 101,
      food: 8.5,
      drinks: null,
      dessert: null,
    });
  });
});

describe("POST /api/restaurants/places-autocomplete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdminMock.mockResolvedValue(true);
    process.env.GOOGLE_MAPS_SERVER_KEY = "test-google-key";
  });

  it("includes suggestedPlaceTypes alongside matchedCuisine", async () => {
    supabaseFromMock.mockReturnValue({
      select: () => ({
        order: async () => ({
          data: [{ name: "Pastries" }, { name: "Sushi" }],
          error: null,
        }),
      }),
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          places: [
            {
              id: "place-1",
              displayName: { text: "Tartine Bakery" },
              formattedAddress: "600 Guerrero St, San Francisco, CA",
              location: { latitude: 37.7614, longitude: -122.4241 },
              addressComponents: [{ longText: "San Francisco", types: ["locality"] }],
              primaryTypeDisplayName: { text: "Bakery" },
              primaryType: "bakery",
            },
            {
              id: "place-2",
              displayName: { text: "Ritual Coffee" },
              formattedAddress: "1026 Valencia St, San Francisco, CA",
              location: { latitude: 37.7564, longitude: -122.4214 },
              addressComponents: [{ longText: "San Francisco", types: ["locality"] }],
              primaryTypeDisplayName: { text: "Coffee Shop" },
              primaryType: "coffee_shop",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    try {
      const res = await postPlacesAutocomplete(
        new Request("http://localhost/api/restaurants/places-autocomplete", {
          method: "POST",
          body: JSON.stringify({ query: "Tartine" }),
        }),
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.results).toHaveLength(2);
      expect(json.results[0]).toMatchObject({
        name: "Tartine Bakery",
        matchedCuisine: "Pastries",
        suggestedPlaceTypes: ["Cafe", "Dessert"],
      });
      expect(json.results[1]).toMatchObject({
        name: "Ritual Coffee",
        matchedCuisine: null,
        suggestedPlaceTypes: ["Cafe"],
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("POST /api/admin/restaurants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdminMock.mockResolvedValue(true);
  });

  it("allows creating a pure Cafe without cuisines and records an initial drinks-only visit", async () => {
    let insertedRestaurant: Record<string, unknown> | null = null;
    let insertedVisit: Record<string, unknown> | null = null;

    serviceFromMock.mockImplementation((table: string) => {
      if (table === "restaurants") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedRestaurant = row;
            return {
              select: () => ({
                single: async () => ({ data: { id: 99 }, error: null }),
              }),
            };
          },
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { category: "Cafe", place_types: ["Cafe"] },
                error: null,
              }),
            }),
          }),
          update: () => ({
            eq: async () => ({ error: null }),
          }),
        };
      }
      if (table === "restaurant_cuisines") {
        return {
          delete: () => ({ eq: async () => ({ error: null }) }),
          insert: async () => ({ error: null }),
        };
      }
      if (table === "restaurant_visits") {
        return {
          insert: async (row: Record<string, unknown>) => {
            insertedVisit = row;
            return { error: null };
          },
          select: () => ({
            eq: async () => ({
              data: [insertedVisit],
              error: null,
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const res = await postAdminRestaurants(
      new Request("http://localhost/api/admin/restaurants", {
        method: "POST",
        body: JSON.stringify({
          action: "create_or_update_restaurant",
          name: "Saint Frank Coffee",
          city: "San Francisco",
          place_types: ["Cafe"],
          cuisines: [],
          drinks: 9.2,
          ambiance: 8.8,
          sound_level: "Quiet",
          vibe_tags: ["Study / Work", "Cozy"],
          last_visited: "2026-06-15",
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.restaurant_id).toBe(99);
    expect(insertedRestaurant).toMatchObject({
      name: "Saint Frank Coffee",
      category: "Cafe",
      place_types: ["Cafe"],
      food: null,
      drinks: 9.2,
      dessert: null,
      ambiance: 8.8,
      sound_level: "Quiet",
      vibe_tags: ["Study / Work", "Cozy"],
    });
    expect(insertedVisit).toMatchObject({
      restaurant_id: 99,
      food: null,
      drinks: 9.2,
      dessert: null,
      ambiance: 8.8,
    });
  });

  it("rejects creating a Restaurant without cuisines", async () => {
    const res = await postAdminRestaurants(
      new Request("http://localhost/api/admin/restaurants", {
        method: "POST",
        body: JSON.stringify({
          action: "create_or_update_restaurant",
          name: "Mystery Diner",
          city: "San Francisco",
          place_types: ["Restaurant"],
          cuisines: [],
          food: 8.5,
        }),
      }),
    );
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toContain("Pick at least one cuisine");
  });

  it("supports 7-dimension log_visit, update_visit, and recalibrate_ratings with sound_level and vibe_tags", async () => {
    const visitInserts: Record<string, unknown>[] = [];
    const visitUpdates: Record<string, unknown>[] = [];
    const restaurantUpdates: Record<string, unknown>[] = [];

    serviceFromMock.mockImplementation((table: string) => {
      if (table === "restaurants") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { category: "Bar", place_types: ["Bar"] },
                error: null,
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            restaurantUpdates.push(payload);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      if (table === "restaurant_visits") {
        return {
          insert: async (row: Record<string, unknown>) => {
            visitInserts.push(row);
            return { error: null };
          },
          select: (_cols: string, opts?: { count?: string; head?: boolean }) => ({
            eq: async () =>
              opts?.head
                ? { count: 1, error: null }
                : {
                    data: [
                      {
                        visited_on: "2026-06-20",
                        food: null,
                        drinks: 9.0,
                        dessert: null,
                        ambiance: 8.5,
                        vegan_options: 7.0,
                        value: 8.0,
                        service: 8.5,
                      },
                    ],
                    error: null,
                  },
          }),
          update: (payload: Record<string, unknown>) => {
            visitUpdates.push(payload);
            return {
              eq: () => ({
                eq: async () => ({ error: null }),
                then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const logRes = await postAdminRestaurants(
      new Request("http://localhost/api/admin/restaurants", {
        method: "POST",
        body: JSON.stringify({
          action: "log_visit",
          restaurant_id: 55,
          visited_on: "2026-06-20",
          drinks: 9.0,
          ambiance: 8.5,
          service: 8.5,
          sound_level: "Moderate",
          vibe_tags: ["Cozy", "Good Seating"],
        }),
      }),
    );
    expect(logRes.status).toBe(200);
    expect(visitInserts[0]).toMatchObject({
      restaurant_id: 55,
      food: null,
      drinks: 9.0,
      dessert: null,
      ambiance: 8.5,
      service: 8.5,
    });
    expect(restaurantUpdates).toContainEqual({
      sound_level: "Moderate",
      vibe_tags: ["Cozy", "Good Seating"],
    });

    const updRes = await postAdminRestaurants(
      new Request("http://localhost/api/admin/restaurants", {
        method: "POST",
        body: JSON.stringify({
          action: "update_visit",
          visit_id: 7,
          restaurant_id: 55,
          drinks: 9.3,
          ambiance: 9.0,
          sound_level: "Quiet",
          vibe_tags: ["Study / Work"],
        }),
      }),
    );
    expect(updRes.status).toBe(200);
    expect(visitUpdates[0]).toMatchObject({
      food: null,
      drinks: 9.3,
      dessert: null,
      ambiance: 9.0,
    });
    expect(restaurantUpdates).toContainEqual({
      sound_level: "Quiet",
      vibe_tags: ["Study / Work"],
    });

    const recalRes = await postAdminRestaurants(
      new Request("http://localhost/api/admin/restaurants", {
        method: "POST",
        body: JSON.stringify({
          action: "recalibrate_ratings",
          restaurant_id: 55,
          drinks: 9.2,
          ambiance: 8.8,
          sound_level: "Lively",
          vibe_tags: ["Date Night"],
        }),
      }),
    );
    expect(recalRes.status).toBe(200);
    expect(restaurantUpdates).toContainEqual({
      sound_level: "Lively",
      vibe_tags: ["Date Night"],
    });
  });
});
