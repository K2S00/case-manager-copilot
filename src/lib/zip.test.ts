import { beforeEach, describe, expect, it } from "vitest";
import { clearZipLookupMemoryCache, lookupUSZip, normalizeUSZip, ZipLookupSequence, type ZipLookupFetcher, type ZipLookupStorage } from "./zip";

function createStorage(): ZipLookupStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
  };
}

function response(zip: string, places: Array<{ city: string; state: string; abbreviation: string; latitude: string; longitude: string }>) {
  return new Response(JSON.stringify({
    "country abbreviation": "US",
    "post code": zip,
    places: places.map((place) => ({
      "place name": place.city,
      state: place.state,
      "state abbreviation": place.abbreviation,
      latitude: place.latitude,
      longitude: place.longitude,
    })),
  }));
}

describe("US ZIP lookup", () => {
  beforeEach(() => clearZipLookupMemoryCache());

  it("preserves leading zeroes, returns preferred city data, and caches successful lookups", async () => {
    const calls: string[] = [];
    const storage = createStorage();
    const fetcher: ZipLookupFetcher = async (input) => {
      calls.push(String(input));
      return response("02138", [{ city: "Cambridge", state: "Massachusetts", abbreviation: "MA", latitude: "42.377", longitude: "-71.1256" }]);
    };
    expect(normalizeUSZip("02138")).toBe("02138");
    const result = await lookupUSZip("02138", { fetcher, storage, now: 1_000_000 });
    const cached = await lookupUSZip("02138", { fetcher, storage, now: 1_060_000 });
    expect(result.places[0]).toEqual({
      city: "Cambridge", state: "Massachusetts", stateAbbreviation: "MA", latitude: 42.377, longitude: -71.1256,
    });
    expect(cached).toEqual(result);
    expect(calls).toEqual(["https://api.zippopotam.us/us/02138"]);
  });

  it("preserves service ordering for ZIP codes with multiple city names", async () => {
    const result = await lookupUSZip("48017", {
      storage: createStorage(),
      fetcher: async () => response("48017", [
        { city: "Clawson", state: "Michigan", abbreviation: "MI", latitude: "42.5365", longitude: "-83.1503" },
        { city: "Royal Oak", state: "Michigan", abbreviation: "MI", latitude: "42.4895", longitude: "-83.1446" },
      ]),
    });
    expect(result.places.map((place) => place.city)).toEqual(["Clawson", "Royal Oak"]);
  });

  it("ignores an older response after a newer ZIP lookup starts", async () => {
    let finishOld!: (result: Response) => void;
    const sequence = new ZipLookupSequence();
    const written: string[] = [];
    const oldRequest = sequence.begin();
    const oldLookup = lookupUSZip("48017", {
      storage: createStorage(),
      fetcher: () => new Promise((resolve) => { finishOld = resolve; }),
    }).then((result) => {
      if (sequence.isCurrent(oldRequest)) written.push(result.places[0].city);
    });
    const newRequest = sequence.begin();
    const newest = await lookupUSZip("02138", {
      storage: createStorage(),
      fetcher: async () => response("02138", [{ city: "Cambridge", state: "Massachusetts", abbreviation: "MA", latitude: "42.377", longitude: "-71.1256" }]),
    });
    if (sequence.isCurrent(newRequest)) written.push(newest.places[0].city);
    finishOld(response("48017", [{ city: "Clawson", state: "Michigan", abbreviation: "MI", latitude: "42.5365", longitude: "-83.1503" }]));
    await oldLookup;
    expect(written).toEqual(["Cambridge"]);
  });

  it("deduplicates concurrent requests and leaves failed ZIPs available for manual entry", async () => {
    let calls = 0;
    let finish!: (result: Response) => void;
    const storage = createStorage();
    const fetcher: ZipLookupFetcher = () => {
      calls++;
      return new Promise((resolve) => { finish = resolve; });
    };
    const first = lookupUSZip("48017", { fetcher, storage });
    const second = lookupUSZip("48017", { fetcher, storage });
    expect(calls).toBe(1);
    finish(response("48017", [{ city: "Clawson", state: "Michigan", abbreviation: "MI", latitude: "42.5365", longitude: "-83.1503" }]));
    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    await expect(lookupUSZip("00000", { fetcher: async () => new Response("", { status: 404 }), storage })).rejects.toThrow("Enter the city and state manually.");
  });
});
