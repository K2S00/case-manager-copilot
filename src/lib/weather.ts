import type { AppearancePreferences, LocationPermissionStatus, SolarPhase, WeatherLocation, WeatherLocationMode, WeatherState } from "../types";

const CACHE_KEY = "case-manager-copilot:weather-cache:v1";
const LOCATION_KEY = "case-manager-copilot:weather-location:v1";
const CACHE_TTL = 30 * 60 * 1000;
const weatherStates: WeatherState[] = ["sunny", "rain", "thunderstorms", "snow", "fog", "overcast"];
const usStateNames: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts",
  MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
  WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
let memoryCache: string | null = null;
type WeatherCacheEntry = { key: string; location: WeatherLocation; snapshot: WeatherSnapshot };
type InFlightWeatherRequest = { location: WeatherLocation; controller: AbortController; promise: Promise<WeatherSnapshot> };
const inFlightWeatherRequests = new Map<string, InFlightWeatherRequest>();

export type WeatherSnapshot = {
  state: WeatherState;
  sunrise: number | null;
  sunset: number | null;
  timezone: string;
  temperature: number;
  locationLabel: string;
  fetchedAt: number;
};
export type WeatherFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export type WeatherStorage = Pick<Storage, "getItem" | "setItem">;
export type WeatherLocationSettings = {
  mode: WeatherLocationMode;
  automaticLocation: WeatherLocation | null;
  manualLocation: WeatherLocation | null;
  permissionStatus: LocationPermissionStatus;
};

function normalizeWeatherLocation(value: unknown): WeatherLocation | null {
  if (!value || typeof value !== "object") return null;
  const location = value as Partial<WeatherLocation>;
  if (location.kind === "coordinates" && typeof location.latitude === "number" && typeof location.longitude === "number"
    && Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
    && Math.abs(location.latitude) <= 90 && Math.abs(location.longitude) <= 180) {
    return { kind: "coordinates", latitude: location.latitude, longitude: location.longitude };
  }
  if (location.kind === "place" && typeof location.city === "string" && typeof location.state === "string" && typeof location.zip === "string") {
    const coordinates = location.coordinates;
    const validCoordinates = coordinates && Number.isFinite(coordinates.latitude) && Number.isFinite(coordinates.longitude)
      && Math.abs(coordinates.latitude) <= 90 && Math.abs(coordinates.longitude) <= 180;
    return {
      kind: "place",
      city: location.city.slice(0, 80),
      state: location.state.slice(0, 2).toUpperCase(),
      zip: location.zip.replace(/\D/g, "").slice(0, 5),
      ...(validCoordinates ? { coordinates: { latitude: coordinates.latitude, longitude: coordinates.longitude } } : {}),
    };
  }
  return null;
}

function defaultWeatherLocationSettings(): WeatherLocationSettings {
  return { mode: "manual", automaticLocation: null, manualLocation: null, permissionStatus: "unknown" };
}

export function loadWeatherLocationSettings(storage?: WeatherStorage): WeatherLocationSettings {
  try {
    const raw = storage?.getItem(LOCATION_KEY) ?? (typeof localStorage === "undefined" ? null : localStorage.getItem(LOCATION_KEY));
    if (!raw) return defaultWeatherLocationSettings();
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return defaultWeatherLocationSettings();
    const stored = value as Partial<WeatherLocationSettings>;
    if (stored.mode === "auto" || stored.mode === "manual") {
      const permissionStatuses: LocationPermissionStatus[] = ["unknown", "prompt", "granted", "denied", "unavailable"];
      return {
        mode: stored.mode,
        automaticLocation: normalizeWeatherLocation(stored.automaticLocation),
        manualLocation: normalizeWeatherLocation(stored.manualLocation),
        permissionStatus: permissionStatuses.includes(stored.permissionStatus as LocationPermissionStatus) ? stored.permissionStatus as LocationPermissionStatus : "unknown",
      };
    }
    const legacyLocation = normalizeWeatherLocation(value);
    if (legacyLocation?.kind === "coordinates") return { ...defaultWeatherLocationSettings(), mode: "auto", automaticLocation: legacyLocation };
    if (legacyLocation?.kind === "place") return { ...defaultWeatherLocationSettings(), manualLocation: legacyLocation };
    return defaultWeatherLocationSettings();
  } catch {
    return defaultWeatherLocationSettings();
  }
}

function saveWeatherLocationSettings(settings: WeatherLocationSettings, storage?: WeatherStorage): void {
  const target = storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
  if (!target) throw new Error("Local storage is unavailable; the weather location was not saved.");
  target.setItem(LOCATION_KEY, JSON.stringify(settings));
}

export function activeWeatherLocation(settings: WeatherLocationSettings): WeatherLocation | null {
  return settings.mode === "auto" ? settings.automaticLocation ?? settings.manualLocation : settings.manualLocation;
}

export function setWeatherLocationMode(mode: WeatherLocationMode): WeatherLocationSettings {
  const settings = { ...loadWeatherLocationSettings(), mode };
  saveWeatherLocationSettings(settings);
  return settings;
}

export function saveManualWeatherLocation(location: WeatherLocation): WeatherLocationSettings {
  if (location.kind !== "place") throw new Error("Manual weather location must be a city or ZIP code.");
  const settings = { ...loadWeatherLocationSettings(), mode: "manual" as const, manualLocation: normalizeWeatherLocation(location) };
  saveWeatherLocationSettings(settings);
  return settings;
}

export function saveAutomaticWeatherLocation(location: WeatherLocation): WeatherLocationSettings {
  if (location.kind !== "coordinates") throw new Error("Automatic weather location must use browser coordinates.");
  const settings = { ...loadWeatherLocationSettings(), mode: "auto" as const, automaticLocation: normalizeWeatherLocation(location), permissionStatus: "granted" as const };
  saveWeatherLocationSettings(settings);
  return settings;
}

export function saveLocationPermissionStatus(permissionStatus: LocationPermissionStatus): WeatherLocationSettings {
  const settings = { ...loadWeatherLocationSettings(), permissionStatus };
  saveWeatherLocationSettings(settings);
  return settings;
}

export function clearSavedWeatherLocation(): WeatherLocationSettings {
  const settings = loadWeatherLocationSettings();
  cancelPendingWeatherRequests();
  memoryCache = null;
  try { localStorage.removeItem(CACHE_KEY); } catch { /* The in-memory cache remains cleared. */ }
  const cleared = { ...defaultWeatherLocationSettings(), permissionStatus: settings.permissionStatus };
  saveWeatherLocationSettings(cleared);
  return cleared;
}

export function loadWeatherLocation(storage?: WeatherStorage): WeatherLocation | null {
  return activeWeatherLocation(loadWeatherLocationSettings(storage));
}

export function saveWeatherLocation(location: WeatherLocation, storage?: WeatherStorage): void {
  if (location.kind === "coordinates") {
    const settings = { ...loadWeatherLocationSettings(storage), mode: "auto" as const, automaticLocation: location, permissionStatus: "granted" as const };
    saveWeatherLocationSettings(settings, storage);
  } else {
    const settings = { ...loadWeatherLocationSettings(storage), mode: "manual" as const, manualLocation: location };
    saveWeatherLocationSettings(settings, storage);
  }
}

export function removeWeatherLocation(): void {
  clearSavedWeatherLocation();
}

export async function queryLocationPermission(permissions?: Pick<Permissions, "query">): Promise<LocationPermissionStatus> {
  if (!permissions) return "unavailable";
  try {
    const status = await permissions.query({ name: "geolocation" });
    return status.state;
  } catch {
    return "unavailable";
  }
}

export function shouldFetchWeather(
  theme: AppearancePreferences["theme"],
  weatherMode: AppearancePreferences["weatherMode"],
  solarMode: AppearancePreferences["solarMode"] = "manual",
): boolean {
  return theme === "atmosphere" && (weatherMode === "automatic" || solarMode === "automatic");
}

export function effectiveWeatherState(settings: AppearancePreferences, current: WeatherState | null, failed = false): WeatherState {
  if (settings.theme !== "atmosphere") return "sunny";
  if (settings.weatherMode === "manual") return settings.manualWeather;
  return failed ? "sunny" : current ?? "sunny";
}

export function effectiveSolarPhase(settings: AppearancePreferences, current: SolarPhase | null): SolarPhase {
  if (settings.theme !== "atmosphere") return "daytime";
  return settings.solarMode === "manual" ? settings.manualSolar : current ?? "daytime";
}

export function solarPhaseAt(now: number, sunrise: number | null, sunset: number | null): SolarPhase {
  if (sunrise === null || sunset === null || !Number.isFinite(sunrise) || !Number.isFinite(sunset) || sunset <= sunrise) return "daytime";
  if (now >= sunrise - 30 * 60 && now <= sunrise + 45 * 60) return "dawn";
  if (now >= sunset - 45 * 60 && now < sunset) return "golden-hour";
  if (now >= sunset && now <= sunset + 30 * 60) return "twilight";
  if (now > sunrise + 45 * 60 && now < sunset - 45 * 60) return "daytime";
  return "nighttime";
}

export function classifyWeather(code: number): WeatherState {
  if ([95, 96, 99].includes(code)) return "thunderstorms";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "rain";
  if ([45, 48].includes(code)) return "fog";
  if (code === 2 || code === 3) return "overcast";
  return "sunny";
}

function validSolarTime(value: unknown): value is number | null {
  return value === null || typeof value === "number" && Number.isFinite(value);
}

function isWeatherSnapshot(value: unknown): value is WeatherSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<WeatherSnapshot>;
  return typeof snapshot.state === "string" && weatherStates.includes(snapshot.state as WeatherState)
    && typeof snapshot.temperature === "number" && typeof snapshot.locationLabel === "string"
    && typeof snapshot.fetchedAt === "number" && validSolarTime(snapshot.sunrise) && validSolarTime(snapshot.sunset)
    && typeof snapshot.timezone === "string";
}

function readCache(storage?: WeatherStorage): WeatherCacheEntry | null {
  try {
    const raw = storage?.getItem(CACHE_KEY) ?? memoryCache;
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const entry = parsed as { key?: unknown; location?: unknown; snapshot?: unknown };
    const location = normalizeWeatherLocation(entry.location);
    if (typeof entry.key !== "string" || !location || !isWeatherSnapshot(entry.snapshot)) return null;
    return { key: entry.key, location, snapshot: entry.snapshot };
  } catch {
    return null;
  }
}

function writeCache(value: WeatherCacheEntry, storage?: WeatherStorage): void {
  const raw = JSON.stringify(value);
  memoryCache = raw;
  try { storage?.setItem(CACHE_KEY, raw); } catch { /* The in-memory cache remains available. */ }
}

function locationKey(location: WeatherLocation): string {
  if (location.kind === "coordinates") return `coordinates:${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
  if (location.coordinates) return `coordinates:${location.coordinates.latitude.toFixed(5)},${location.coordinates.longitude.toFixed(5)}`;
  return `place:${location.zip.trim()}:${location.city.trim().toLowerCase()}:${location.state.trim().toLowerCase()}`;
}

type CoordinatePoint = { latitude: number; longitude: number };

function locationCoordinates(location: WeatherLocation): CoordinatePoint | null {
  if (location.kind === "coordinates") return { latitude: location.latitude, longitude: location.longitude };
  return location.coordinates ?? null;
}

function distanceMeters(first: CoordinatePoint, second: CoordinatePoint): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const lat1 = radians(first.latitude);
  const lat2 = radians(second.latitude);
  const deltaLat = lat2 - lat1;
  const deltaLon = radians(second.longitude - first.longitude);
  const haversine = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function sameRefreshLocation(first: WeatherLocation, second: WeatherLocation): boolean {
  if (locationKey(first) === locationKey(second)) return true;
  const firstCoordinates = locationCoordinates(first);
  const secondCoordinates = locationCoordinates(second);
  return Boolean(firstCoordinates && secondCoordinates && distanceMeters(firstCoordinates, secondCoordinates) <= 8_000);
}

async function jsonRequest<T>(url: string, fetcher: WeatherFetcher, controller: AbortController): Promise<T> {
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    if (controller.signal.aborted) throw new Error("Weather request was cancelled.");
    const response = await fetcher(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (controller.signal.aborted) throw new Error("Weather request was cancelled.");
    if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}.`);
    return await response.json() as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchWeather(
  location: WeatherLocation,
  options: { fetcher?: WeatherFetcher; storage?: WeatherStorage; now?: number; forceRefresh?: boolean } = {},
): Promise<WeatherSnapshot> {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now();
  const key = locationKey(location);
  const cached = readCache(options.storage);
  const age = cached ? now - cached.snapshot.fetchedAt : Infinity;
  const sameCachedLocation = cached ? sameRefreshLocation(cached.location, location) : false;
  if (!options.forceRefresh && cached && sameCachedLocation && age >= 0 && age < CACHE_TTL) return cached.snapshot;
  const activeRequest = [...inFlightWeatherRequests.values()].find((request) => sameRefreshLocation(request.location, location));
  if (activeRequest) return activeRequest.promise;

  const controller = new AbortController();
  const promise = (async (): Promise<WeatherSnapshot> => {
    try {
    let latitude: number;
    let longitude: number;
    let locationLabel: string;
    if (location.kind === "coordinates" || location.coordinates) {
      const coordinates = locationCoordinates(location);
      if (!coordinates) throw new Error("Weather location coordinates are invalid.");
      latitude = coordinates.latitude;
      longitude = coordinates.longitude;
      locationLabel = location.kind === "coordinates"
        ? `Approx. location · ${latitude.toFixed(2)}, ${longitude.toFixed(2)}`
        : [location.city, location.state].filter(Boolean).join(", ");
    } else {
      const query = location.zip.trim() || location.city.trim();
      if (!query) throw new Error("Enter a weather city/state or ZIP code first.");
      const geocodeUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
      geocodeUrl.search = new URLSearchParams({ name: query, count: "10", language: "en", format: "json", countryCode: "US" }).toString();
      const geocoding = await jsonRequest<{ results?: Array<{ latitude: number; longitude: number; name: string; admin1?: string; country_code?: string }> }>(geocodeUrl.toString(), fetcher, controller);
      const requestedState = location.zip.trim() ? "" : location.state.trim().toUpperCase();
      const expectedState = usStateNames[requestedState] ?? requestedState;
      const result = requestedState
        ? geocoding.results?.find((item) => item.country_code === "US" && item.admin1?.toLowerCase() === expectedState.toLowerCase())
        : geocoding.results?.find((item) => item.country_code === "US") ?? geocoding.results?.[0];
      if (requestedState && !result) throw new Error("Open-Meteo could not find that weather location in the selected state.");
      if (!result) throw new Error("Open-Meteo could not find that weather location.");
      latitude = result.latitude;
      longitude = result.longitude;
      locationLabel = [result.name, result.admin1].filter(Boolean).join(", ");
    }

    const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
    forecastUrl.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,weather_code,is_day",
      daily: "sunrise,sunset",
      forecast_days: "1",
      timezone: "auto",
      timeformat: "unixtime",
    }).toString();
    const forecast = await jsonRequest<{
      timezone?: string;
      current?: { time?: number; temperature_2m?: number; weather_code?: number; is_day?: number };
      daily?: { sunrise?: number[]; sunset?: number[] };
    }>(forecastUrl.toString(), fetcher, controller);
    if (!forecast.current || typeof forecast.current.weather_code !== "number" || typeof forecast.current.is_day !== "number" || typeof forecast.current.temperature_2m !== "number") {
      throw new Error("Open-Meteo returned incomplete current conditions.");
    }
    const snapshot: WeatherSnapshot = {
      state: classifyWeather(forecast.current.weather_code),
      sunrise: forecast.daily?.sunrise?.[0] ?? null,
      sunset: forecast.daily?.sunset?.[0] ?? null,
      timezone: forecast.timezone ?? "UTC",
      temperature: forecast.current.temperature_2m,
      locationLabel,
      fetchedAt: now,
    };
    if (controller.signal.aborted) throw new Error("Weather request was cancelled.");
    writeCache({ key, location, snapshot }, options.storage);
    return snapshot;
    } catch (error) {
    if (controller.signal.aborted) throw error;
    if (sameCachedLocation && cached) return cached.snapshot;
    throw error;
    }
  })();
  const active: InFlightWeatherRequest = { location, controller, promise };
  inFlightWeatherRequests.set(key, active);
  try {
    return await promise;
  } finally {
    if (inFlightWeatherRequests.get(key) === active) inFlightWeatherRequests.delete(key);
  }
}

export function cancelPendingWeatherRequests(): void {
  for (const request of inFlightWeatherRequests.values()) request.controller.abort();
  inFlightWeatherRequests.clear();
}

export function requestBrowserWeatherLocation(
  geolocation: Pick<Geolocation, "getCurrentPosition">,
  options: { maximumAge?: number; timeout?: number } = {},
): Promise<WeatherLocation> {
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      (position) => resolve({ kind: "coordinates", latitude: position.coords.latitude, longitude: position.coords.longitude }),
      (error) => reject(new Error(error.code === 1 ? "Location permission was denied. Enter a city/state or ZIP instead." : "Could not read your current location. Enter a city/state or ZIP instead.")),
      { enableHighAccuracy: false, maximumAge: options.maximumAge ?? 15 * 60 * 1000, timeout: options.timeout ?? 10_000 },
    );
  });
}
