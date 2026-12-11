import { describe, expect, it } from "vitest";
import { cancelPendingWeatherRequests, classifyWeather, effectiveSolarPhase, effectiveWeatherState, fetchWeather, queryLocationPermission, requestBrowserWeatherLocation, shouldFetchWeather, solarPhaseAt, type WeatherFetcher, type WeatherStorage } from "./weather";
import { normalizeAppearance } from "./appearance";
import { emptyAppData, type WeatherLocation } from "../types";

const settings = { ...emptyAppData.preferences.appearance, theme: "atmosphere" as const };

describe("appearance weather states", () => {
  it("classifies weather separately from the five solar phases", () => {
    expect(classifyWeather(0)).toBe("sunny");
    expect(classifyWeather(61)).toBe("rain");
    expect(classifyWeather(95)).toBe("thunderstorms");
    expect(classifyWeather(71)).toBe("snow");
    expect(classifyWeather(45)).toBe("fog");
    expect(classifyWeather(3)).toBe("overcast");

    const sunrise = 100_000;
    const sunset = 140_000;
    expect(solarPhaseAt(sunrise - 30 * 60, sunrise, sunset)).toBe("dawn");
    expect(solarPhaseAt(sunrise + 45 * 60, sunrise, sunset)).toBe("dawn");
    expect(solarPhaseAt(sunrise + 45 * 60 + 1, sunrise, sunset)).toBe("daytime");
    expect(solarPhaseAt(sunset - 45 * 60, sunrise, sunset)).toBe("golden-hour");
    expect(solarPhaseAt(sunset - 1, sunrise, sunset)).toBe("golden-hour");
    expect(solarPhaseAt(sunset, sunrise, sunset)).toBe("twilight");
    expect(solarPhaseAt(sunset + 30 * 60, sunrise, sunset)).toBe("twilight");
    expect(solarPhaseAt(sunset + 30 * 60 + 1, sunrise, sunset)).toBe("nighttime");
    expect(solarPhaseAt(0, null, null)).toBe("daytime");
  });

  it("keeps solar and weather previews independent", () => {
    expect(shouldFetchWeather("professional", "automatic")).toBe(false);
    expect(shouldFetchWeather("atmosphere", "manual", "manual")).toBe(false);
    expect(shouldFetchWeather("atmosphere", "automatic", "manual")).toBe(true);
    expect(shouldFetchWeather("atmosphere", "manual", "automatic")).toBe(true);
    expect(effectiveWeatherState({ ...settings, weatherMode: "manual", manualWeather: "rain" }, null)).toBe("rain");
    expect(effectiveWeatherState(settings, null, true)).toBe("sunny");
    expect(effectiveSolarPhase({ ...settings, solarMode: "manual", manualSolar: "twilight" }, null)).toBe("twilight");
    expect(effectiveWeatherState({ ...settings, weatherMode: "manual", manualWeather: "snow" }, "rain")).toBe("snow");
    expect(effectiveSolarPhase({ ...settings, solarMode: "manual", manualSolar: "nighttime" }, "dawn")).toBe("nighttime");
  });

  it("migrates previously saved solar states from the old combined weather selector", () => {
    const migrated = normalizeAppearance({ theme: "atmosphere", weatherMode: "manual", manualWeather: "sunrise" });
    expect(migrated.weatherMode).toBe("manual");
    expect(migrated.manualWeather).toBe("sunny");
    expect(migrated.solarMode).toBe("manual");
    expect(migrated.manualSolar).toBe("dawn");
  });

  it("looks up the selected weather location and caches the automatic result", async () => {
    const values = new Map<string, string>();
    const storage: WeatherStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
    const calls: string[] = [];
    const fetcher: WeatherFetcher = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("geocoding-api")) return new Response(JSON.stringify({ results: [
        { latitude: 43.6, longitude: -70.3, name: "Portland", admin1: "Maine", country_code: "US" },
        { latitude: 45.5, longitude: -122.6, name: "Portland", admin1: "Oregon", country_code: "US" },
      ] }));
      return new Response(JSON.stringify({ timezone: "America/Los_Angeles", current: { time: 1_000_000, temperature_2m: 18, weather_code: 3, is_day: 1 }, daily: { sunrise: [900_000], sunset: [2_000_000] } }));
    };
    const location: WeatherLocation = { kind: "place", city: "Portland", state: "OR", zip: "" };
    const first = await fetchWeather(location, { fetcher, storage, now: 1_000_000_000 });
    const cached = await fetchWeather(location, { fetcher, storage, now: 1_000_000_000 + 60_000 });
    expect(first.state).toBe("overcast");
    expect(first.sunrise).toBe(900_000);
    expect(first.sunset).toBe(2_000_000);
    expect(first.timezone).toBe("America/Los_Angeles");
    expect(first.locationLabel).toBe("Portland, Oregon");
    expect(new URL(calls[0]).searchParams.get("name")).toBe("Portland");
    expect(new URL(calls[1]).searchParams.get("latitude")).toBe("45.5");
    expect(new URL(calls[1]).searchParams.get("timezone")).toBe("auto");
    expect(new URL(calls[1]).searchParams.get("timeformat")).toBe("unixtime");
    expect(cached).toEqual(first);
    expect(calls).toHaveLength(2);
  });

  it("uses ZIP lookup coordinates directly without a second geocoding request", async () => {
    const calls: string[] = [];
    const location: WeatherLocation = {
      kind: "place",
      city: "Clawson",
      state: "MI",
      zip: "48017",
      coordinates: { latitude: 42.5365, longitude: -83.1503 },
    };
    const snapshot = await fetchWeather(location, {
      storage: { getItem: () => null, setItem: () => undefined },
      fetcher: async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ current: { temperature_2m: 18, weather_code: 0, is_day: 1 }, daily: { sunrise: [900_000], sunset: [2_000_000] } }));
      },
    });
    expect(snapshot.locationLabel).toBe("Clawson, MI");
    expect(calls).toHaveLength(1);
    const forecastUrl = new URL(calls[0]);
    expect(forecastUrl.pathname).toBe("/v1/forecast");
    expect(forecastUrl.searchParams.get("latitude")).toBe("42.5365");
    expect(forecastUrl.searchParams.get("longitude")).toBe("-83.1503");
  });

  it("uses cached weather offline and reports permission denial without retrying", async () => {
    const values = new Map<string, string>();
    const storage: WeatherStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
    const location: WeatherLocation = { kind: "coordinates", latitude: 45.5, longitude: -122.6 };
    const fetcher: WeatherFetcher = async () => new Response(JSON.stringify({ current: { time: 1_000_000, temperature_2m: 18, weather_code: 0, is_day: 1 }, daily: { sunrise: [0], sunset: [2_000_000] } }));
    const cached = await fetchWeather(location, { fetcher, storage, now: 1_000_000_000 });
    const offline = await fetchWeather(location, { fetcher: async () => { throw new Error("offline"); }, storage, now: 1_000_000_000 + 31 * 60_000 });
    expect(offline).toEqual(cached);
    await expect(fetchWeather(
      { kind: "place", city: "Seattle", state: "WA", zip: "" },
      { fetcher: async () => { throw new Error("offline"); }, storage, now: 1_000_000_000 + 31 * 60_000 },
    )).rejects.toThrow("offline");

    const denied = requestBrowserWeatherLocation({
      getCurrentPosition: (_success, error) => error?.({ code: 1 } as GeolocationPositionError),
    });
    await expect(denied).rejects.toThrow("Location permission was denied");
    await expect(queryLocationPermission()).resolves.toBe("unavailable");
  });

  it("refreshes only after cache expiry, significant movement, or an explicit refresh", async () => {
    const values = new Map<string, string>();
    const storage: WeatherStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
    let calls = 0;
    const fetcher: WeatherFetcher = async () => {
      calls++;
      return new Response(JSON.stringify({ current: { temperature_2m: 18, weather_code: 0, is_day: 1 }, daily: { sunrise: [900_000], sunset: [2_000_000] } }));
    };
    const origin: WeatherLocation = { kind: "coordinates", latitude: 42, longitude: -83 };
    const startedAt = 1_000_000_000;
    await fetchWeather(origin, { fetcher, storage, now: startedAt });
    await fetchWeather({ kind: "coordinates", latitude: 42.05, longitude: -83 }, { fetcher, storage, now: startedAt + 60_000 });
    expect(calls).toBe(1);
    await fetchWeather(origin, { fetcher, storage, now: startedAt + 30 * 60_000 });
    expect(calls).toBe(2);
    const moved: WeatherLocation = { kind: "coordinates", latitude: 42.1, longitude: -83 };
    await fetchWeather(moved, { fetcher, storage, now: startedAt + 31 * 60_000 });
    expect(calls).toBe(3);
    await fetchWeather(moved, { fetcher, storage, now: startedAt + 32 * 60_000, forceRefresh: true });
    expect(calls).toBe(4);
  });

  it("deduplicates in-flight weather requests and cancels them without caching stale data", async () => {
    const values = new Map<string, string>();
    const storage: WeatherStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
    let calls = 0;
    const location: WeatherLocation = { kind: "coordinates", latitude: 34.05, longitude: -118.24 };
    const fetcher: WeatherFetcher = (_input, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    };
    const first = fetchWeather(location, { fetcher, storage });
    const second = fetchWeather(location, { fetcher, storage });
    expect(calls).toBe(1);
    cancelPendingWeatherRequests();
    await expect(Promise.all([first, second])).rejects.toThrow("aborted");
    expect(values.has("case-manager-copilot:weather-cache:v1")).toBe(false);
  });
});
