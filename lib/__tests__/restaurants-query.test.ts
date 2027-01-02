import { describe, it, expect } from "vitest";
import {
  mapRestaurantRow,
  matchCuisineFromGoogleType,
  suggestPlaceTypesFromGoogleType,
  filterAdminRestaurants,
  isRatedRestaurant,
  partitionRestaurants,
  pickRandom,
  suggestPersonalRestaurants,
  bayesianScore,
} from "@/lib/restaurants-query";

const baseRow = {
  id: 1,
  name: "Test",
  city: "SF",
  category: "Food",
  overall: 8.5,
  food: 8,
  drinks: null,
  dessert: null,
  value: 8,
  service: 8,
  ambiance: 8,
  vegan_options: null,
  sound_level: null,
  vibe_tags: [] as string[],
  note: null,
  last_visited: null,
  address: null,
  lat: null,
  lng: null,
  place_id: null,
  photos: null,
  visit_count: 1,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const unratedDefaults = {
  overall: 0,
  food: null,
  drinks: null,
  dessert: null,
  value: null,
  service: null,
  ambiance: null,
  vegan_options: null,
};

describe("mapRestaurantRow", () => {
  it("flattens restaurant_cuisines into a sorted cuisines array", () => {
    const r = mapRestaurantRow({
      ...baseRow,
      restaurant_cuisines: [
        { cuisine_name: "Sushi" },
        { cuisine_name: "Japanese" },
      ],
    });
    expect(r.cuisines).toEqual(["Japanese", "Sushi"]);
  });

  it("derives place_types from legacy category when place_types column is absent", () => {
    expect(mapRestaurantRow({ ...baseRow, category: "Food" }).place_types).toEqual(["Restaurant"]);
    expect(mapRestaurantRow({ ...baseRow, category: "Drink" }).place_types).toEqual(["Bar"]);
    expect(mapRestaurantRow({ ...baseRow, category: "Dessert" }).place_types).toEqual(["Dessert"]);
    expect(mapRestaurantRow({ ...baseRow, category: "Cafe" }).place_types).toEqual(["Cafe"]);
  });

  it("preserves explicit place_types, drinks, dessert, sound_level, and vibe_tags", () => {
    const r = mapRestaurantRow({
      ...baseRow,
      category: "Cafe",
      place_types: ["Cafe", "Dessert"],
      drinks: 9.1,
      dessert: 8.7,
      sound_level: "Quiet",
      vibe_tags: ["Cozy", "Study / Work"],
      restaurant_cuisines: [{ cuisine_name: "Pastries" }],
    });
    expect(r.place_types).toEqual(["Cafe", "Dessert"]);
    expect(r.drinks).toBe(9.1);
    expect(r.dessert).toBe(8.7);
    expect(r.sound_level).toBe("Quiet");
    expect(r.vibe_tags).toEqual(["Cozy", "Study / Work"]);
    expect(r.cuisines).toEqual(["Pastries"]);
  });

  it("returns an empty cuisines array when the embed is missing, null, or empty", () => {
    expect(mapRestaurantRow({ ...baseRow }).cuisines).toEqual([]);
    expect(mapRestaurantRow({ ...baseRow, restaurant_cuisines: null }).cuisines).toEqual([]);
    expect(mapRestaurantRow({ ...baseRow, restaurant_cuisines: [] }).cuisines).toEqual([]);
  });

  it("does not leak the raw restaurant_cuisines key onto the output", () => {
    const r = mapRestaurantRow({
      ...baseRow,
      restaurant_cuisines: [{ cuisine_name: "Italian" }],
    });
    expect("restaurant_cuisines" in r).toBe(false);
  });
});

describe("suggestPlaceTypesFromGoogleType", () => {
  it("maps coffee/cafe/tea types to ['Cafe']", () => {
    expect(suggestPlaceTypesFromGoogleType("Coffee Shop", "coffee_shop")).toEqual(["Cafe"]);
    expect(suggestPlaceTypesFromGoogleType("Café", "cafe")).toEqual(["Cafe"]);
    expect(suggestPlaceTypesFromGoogleType("Tea House", null)).toEqual(["Cafe"]);
    expect(suggestPlaceTypesFromGoogleType(null, "tea_house")).toEqual(["Cafe"]);
  });

  it("maps bar/cocktail/wine/pub/brewery types to ['Bar']", () => {
    expect(suggestPlaceTypesFromGoogleType("Bar", "bar")).toEqual(["Bar"]);
    expect(suggestPlaceTypesFromGoogleType("Cocktail Bar", "cocktail_bar")).toEqual(["Bar"]);
    expect(suggestPlaceTypesFromGoogleType("Wine Bar", "wine_bar")).toEqual(["Bar"]);
    expect(suggestPlaceTypesFromGoogleType("Pub", "pub")).toEqual(["Bar"]);
    expect(suggestPlaceTypesFromGoogleType("Brewery", "brewery")).toEqual(["Bar"]);
  });

  it("maps ice cream/dessert/donut types to ['Dessert']", () => {
    expect(suggestPlaceTypesFromGoogleType("Ice Cream Shop", "ice_cream_shop")).toEqual(["Dessert"]);
    expect(suggestPlaceTypesFromGoogleType("Dessert Shop", "dessert_shop")).toEqual(["Dessert"]);
    expect(suggestPlaceTypesFromGoogleType("Donut Shop", "donut_shop")).toEqual(["Dessert"]);
  });

  it("maps bakery to ['Cafe', 'Dessert']", () => {
    expect(suggestPlaceTypesFromGoogleType("Bakery", "bakery")).toEqual(["Cafe", "Dessert"]);
    expect(suggestPlaceTypesFromGoogleType("Bakery", null)).toEqual(["Cafe", "Dessert"]);
  });

  it("defaults everything else to ['Restaurant']", () => {
    expect(suggestPlaceTypesFromGoogleType("Sushi Restaurant", "sushi_restaurant")).toEqual([
      "Restaurant",
    ]);
    expect(suggestPlaceTypesFromGoogleType(null, null)).toEqual(["Restaurant"]);
    expect(suggestPlaceTypesFromGoogleType("", undefined)).toEqual(["Restaurant"]);
  });
});

describe("matchCuisineFromGoogleType", () => {
  const cuisines = [
    "American",
    "Italian",
    "Japanese",
    "Korean",
    "Pastries",
    "Pizza",
    "Sushi",
    "Indian",
    "Mediterranean",
  ];

  it("matches the display name suffix against a cuisine (tier 2: cuisine-in-signal)", () => {
    expect(matchCuisineFromGoogleType("Sushi Restaurant", null, cuisines)).toBe(
      "Sushi",
    );
  });

  it("matches the raw enum after underscore→space normalization", () => {
    expect(
      matchCuisineFromGoogleType(undefined, "korean_restaurant", cuisines),
    ).toBe("Korean");
  });

  it("is case insensitive", () => {
    expect(matchCuisineFromGoogleType("ITALIAN RESTAURANT", null, cuisines)).toBe(
      "Italian",
    );
  });

  it("returns null when no signal is provided", () => {
    expect(matchCuisineFromGoogleType(null, null, cuisines)).toBeNull();
    expect(matchCuisineFromGoogleType(undefined, undefined, cuisines)).toBeNull();
    expect(matchCuisineFromGoogleType("", "", cuisines)).toBeNull();
  });

  it("returns null when the signal has no overlap with any cuisine", () => {
    expect(matchCuisineFromGoogleType("Movie Theater", null, cuisines)).toBeNull();
  });

  it("matches the cuisine inside a longer Google label (tier 2)", () => {
    expect(
      matchCuisineFromGoogleType("Korean Barbecue Restaurant", null, cuisines),
    ).toBe("Korean");
  });

  it("falls back to signal-in-cuisine when only the short form is available (tier 1)", () => {
    expect(matchCuisineFromGoogleType(undefined, "pizza", cuisines)).toBe(
      "Pizza",
    );
  });

  it("prefers an exact match (tier 3) over a substring match (tier 2)", () => {
    expect(
      matchCuisineFromGoogleType("Pizza Restaurant", "italian", cuisines),
    ).toBe("Italian");
  });

  it("prefers an exact match across signals regardless of order", () => {
    expect(
      matchCuisineFromGoogleType("italian", "pizza_restaurant", cuisines),
    ).toBe("Italian");
  });

  it("ignores trailing-suffix decorations", () => {
    expect(matchCuisineFromGoogleType("Indian Bakery", null, cuisines)).toBe(
      "Indian",
    );
  });

  it("returns the first cuisine when two cuisines tie at the same score", () => {
    const ordered = ["Japanese", "Sushi"];
    expect(
      matchCuisineFromGoogleType("Japanese Sushi Restaurant", null, ordered),
    ).toBe("Japanese");

    const reversed = ["Sushi", "Japanese"];
    expect(
      matchCuisineFromGoogleType("Japanese Sushi Restaurant", null, reversed),
    ).toBe("Sushi");
  });

  it("returns null for an empty cuisine list", () => {
    expect(matchCuisineFromGoogleType("Sushi Restaurant", null, [])).toBeNull();
  });

  it("no longer maps coffee_shop or tea_house to a Cafe cuisine", () => {
    expect(matchCuisineFromGoogleType("Coffee Shop", "coffee_shop", cuisines)).toBeNull();
    expect(matchCuisineFromGoogleType("Tea House", "tea_house", cuisines)).toBeNull();
  });

  it("maps bakery and pastry shop to Pastries and keeps Greek/Pakistani aliases", () => {
    expect(matchCuisineFromGoogleType("Bakery", "bakery", cuisines)).toBe("Pastries");
    expect(matchCuisineFromGoogleType("Pastry Shop", "pastry_shop", cuisines)).toBe("Pastries");
    expect(matchCuisineFromGoogleType("Greek Restaurant", "greek_restaurant", cuisines)).toBe(
      "Mediterranean",
    );
    expect(matchCuisineFromGoogleType("Pakistani Restaurant", null, cuisines)).toBe("Indian");
  });

  it("only applies an alias when the target cuisine is in the list", () => {
    const withoutPastries = cuisines.filter((c) => c !== "Pastries");
    expect(matchCuisineFromGoogleType("Bakery", "bakery", withoutPastries)).toBeNull();
  });
});

describe("filterAdminRestaurants", () => {
  it("filters by city, cuisine, category/placeType, status, and sorts results", () => {
    const rows = [
      mapRestaurantRow({
        ...baseRow,
        id: 1,
        name: "Bistro A",
        city: "SF",
        category: "Restaurant",
        place_types: ["Restaurant"],
        overall: 9.2,
        food: 9,
        lat: 37.77,
        lng: -122.41,
        visit_count: 2,
        restaurant_cuisines: [{ cuisine_name: "French" }],
      }),
      mapRestaurantRow({
        ...baseRow,
        ...unratedDefaults,
        id: 2,
        name: "Stub Cafe",
        city: "NYC",
        category: "Drink",
        lat: null,
        lng: null,
        visit_count: 0,
        restaurant_cuisines: [],
      }),
      mapRestaurantRow({
        ...baseRow,
        id: 3,
        name: "Sushi Spot",
        city: "SF",
        category: "Restaurant",
        place_types: ["Restaurant", "Bar"],
        overall: 8.8,
        food: 9,
        drinks: 8.5,
        lat: 37.78,
        lng: -122.42,
        visit_count: 1,
        vibe_tags: ["Date Night"],
        restaurant_cuisines: [{ cuisine_name: "Sushi" }],
      }),
    ];

    expect(filterAdminRestaurants(rows, { city: "SF" }).map((r) => r.name)).toEqual([
      "Bistro A",
      "Sushi Spot",
    ]);
    expect(filterAdminRestaurants(rows, { cuisine: "Sushi" }).map((r) => r.name)).toEqual([
      "Sushi Spot",
    ]);
    expect(filterAdminRestaurants(rows, { category: "Drink" }).map((r) => r.name)).toEqual([
      "Sushi Spot",
      "Stub Cafe",
    ]);
    expect(filterAdminRestaurants(rows, { placeType: "Bar" }).map((r) => r.name)).toEqual([
      "Sushi Spot",
      "Stub Cafe",
    ]);
    expect(filterAdminRestaurants(rows, { query: "date night" }).map((r) => r.name)).toEqual([
      "Sushi Spot",
    ]);
    expect(filterAdminRestaurants(rows, { status: "unrated" }).map((r) => r.name)).toEqual([
      "Stub Cafe",
    ]);
    expect(filterAdminRestaurants(rows, { status: "missing_coords" }).map((r) => r.name)).toEqual([
      "Stub Cafe",
    ]);
    expect(filterAdminRestaurants(rows, { status: "missing_cuisine" }).map((r) => r.name)).toEqual([
      "Stub Cafe",
    ]);
    expect(
      filterAdminRestaurants(rows, { sortKey: "name", sortDir: "asc" }).map((r) => r.name),
    ).toEqual(["Bistro A", "Stub Cafe", "Sushi Spot"]);
  });
});

describe("isRatedRestaurant & partitionRestaurants", () => {
  it("treats any non-null rating dimension or positive overall as rated", () => {
    const foodRated = mapRestaurantRow({
      ...baseRow,
      id: 1,
      name: "Food Spot",
      food: 8.5,
      overall: 8.4,
    });
    const cafeDrinksOnly = mapRestaurantRow({
      ...baseRow,
      ...unratedDefaults,
      id: 2,
      name: "Matcha Cafe",
      category: "Cafe",
      place_types: ["Cafe"],
      drinks: 9.0,
      ambiance: 8.5,
      overall: 8.78,
    });
    const dessertOnly = mapRestaurantRow({
      ...baseRow,
      ...unratedDefaults,
      id: 3,
      name: "Gelato",
      category: "Dessert",
      place_types: ["Dessert"],
      dessert: 9.2,
      overall: 9.2,
    });
    const overallOnlyLegacy = mapRestaurantRow({
      ...baseRow,
      ...unratedDefaults,
      id: 4,
      name: "Legacy Overall",
      overall: 7.5,
    });
    const unratedRow = mapRestaurantRow({
      ...baseRow,
      ...unratedDefaults,
      id: 5,
      name: "Want To Go Spot",
    });

    expect(isRatedRestaurant(foodRated)).toBe(true);
    expect(isRatedRestaurant(cafeDrinksOnly)).toBe(true);
    expect(isRatedRestaurant(dessertOnly)).toBe(true);
    expect(isRatedRestaurant(overallOnlyLegacy)).toBe(true);
    expect(isRatedRestaurant(unratedRow)).toBe(false);

    const partitioned = partitionRestaurants([
      foodRated,
      cafeDrinksOnly,
      unratedRow,
    ]);
    expect(partitioned.rated.map((r) => r.name)).toEqual(["Food Spot", "Matcha Cafe"]);
    expect(partitioned.wantToGo.map((r) => r.name)).toEqual(["Want To Go Spot"]);
  });
});

describe("pickRandom", () => {
  it("returns all items when count >= items.length", () => {
    expect(pickRandom(["A", "B"], 3, 0)).toEqual(["A", "B"]);
  });

  it("deterministically samples count items and varies with seed", () => {
    const items = ["Italian", "Sushi", "Mexican", "Thai", "Indian", "Korean"];
    const first = pickRandom(items, 3, 0);
    const repeat = pickRandom(items, 3, 0);
    const reshuffled = pickRandom(items, 3, 1);

    expect(first).toHaveLength(3);
    expect(first).toEqual(repeat);
    expect(reshuffled).toHaveLength(3);
    expect(reshuffled).not.toEqual(first);
  });
});

describe("suggestPersonalRestaurants", () => {
  it("excludes unrated bookmarks in rated mode and returns them in want_to_go mode", () => {
    const rows = [
      mapRestaurantRow({
        ...baseRow,
        id: 1,
        name: "Top Sushi",
        city: "SF",
        category: "Food",
        overall: 9.1,
        food: 9.2,
        restaurant_cuisines: [{ cuisine_name: "Sushi" }],
      }),
      mapRestaurantRow({
        ...baseRow,
        id: 2,
        name: "Good Sushi",
        city: "SF",
        category: "Food",
        overall: 8.3,
        food: 8.4,
        restaurant_cuisines: [{ cuisine_name: "Sushi" }],
      }),
      mapRestaurantRow({
        ...baseRow,
        ...unratedDefaults,
        id: 3,
        name: "Bookmarked Sushi",
        city: "SF",
        category: "Food",
        restaurant_cuisines: [{ cuisine_name: "Sushi" }],
      }),
    ];

    const ratedPicks = suggestPersonalRestaurants(rows, {
      city: "SF",
      category: "Food",
      cuisine: "Sushi",
      mode: "rated",
    });
    expect(ratedPicks.map((r) => r.name)).toEqual(["Top Sushi", "Good Sushi"]);

    const wantToGoPicks = suggestPersonalRestaurants(rows, {
      city: "SF",
      category: "Food",
      cuisine: "Sushi",
      mode: "want_to_go",
    });
    expect(wantToGoPicks.map((r) => r.name)).toEqual(["Bookmarked Sushi"]);
  });

  it("ranks hybrid spots by active placeType lens and supports vibe/sound filters", () => {
    const rows = [
      mapRestaurantRow({
        ...baseRow,
        ...unratedDefaults,
        id: 1,
        name: "Great Coffee Meh Pastry",
        city: "SF",
        category: "Cafe",
        place_types: ["Cafe", "Dessert"],
        drinks: 9.5,
        dessert: 6.5,
        ambiance: 9.0,
        sound_level: "Quiet",
        vibe_tags: ["Study / Work", "Cozy"],
        overall: 8.5,
      }),
      mapRestaurantRow({
        ...baseRow,
        ...unratedDefaults,
        id: 2,
        name: "Amazing Pastry Decent Coffee",
        city: "SF",
        category: "Cafe",
        place_types: ["Cafe", "Dessert"],
        drinks: 7.0,
        dessert: 9.6,
        ambiance: 7.5,
        sound_level: "Moderate",
        vibe_tags: ["Cozy"],
        overall: 9.48,
      }),
    ];

    // Under Cafe lens, Great Coffee Meh Pastry beats Amazing Pastry Decent Coffee
    expect(
      suggestPersonalRestaurants(rows, { placeType: "Cafe" }).map((r) => r.name),
    ).toEqual(["Great Coffee Meh Pastry", "Amazing Pastry Decent Coffee"]);

    // Under Dessert lens, Amazing Pastry Decent Coffee wins
    expect(
      suggestPersonalRestaurants(rows, { placeType: "Dessert" }).map((r) => r.name),
    ).toEqual(["Amazing Pastry Decent Coffee", "Great Coffee Meh Pastry"]);

    // Filter by vibeTag & soundLevel
    expect(
      suggestPersonalRestaurants(rows, { vibeTag: "Study / Work", soundLevel: "Quiet" }).map(
        (r) => r.name,
      ),
    ).toEqual(["Great Coffee Meh Pastry"]);
  });
});

describe("bayesianScore", () => {
  it("weights rating toward priorMean when reviewCount is small", () => {
    expect(bayesianScore(5.0, 50, 50, 4.0)).toBeCloseTo(4.5, 5);
    expect(bayesianScore(4.8, 500)).toBeGreaterThan(bayesianScore(4.8, 60));
  });
});

describe("verifyAdminToken", () => {
  it("accepts either the raw ADMIN_PASSWORD or its SHA-256 hex session token", async () => {
    const prev = process.env.ADMIN_PASSWORD;
    process.env.ADMIN_PASSWORD = "test-secret-password";
    try {
      const { verifyAdminToken, getAdminSessionToken } = await import("@/lib/auth");
      const token = getAdminSessionToken();
      expect(token).toBeTruthy();
      expect(verifyAdminToken("test-secret-password")).toBe(true);
      expect(verifyAdminToken(token!)).toBe(true);
      expect(verifyAdminToken("wrong-password")).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prev;
    }
  });
});
