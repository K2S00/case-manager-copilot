export type ZipPlace = {
  city: string;
  state: string;
  stateAbbreviation: string;
  latitude: number;
  longitude: number;
};

export type ZipLookupResult = { zip: string; places: ZipPlace[] };
export type ZipLookupFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export type ZipLookupStorage = Pick<Storage, "getItem" | "setItem">;

const CACHE_KEY = "case-manager-copilot:zip-cache:v1";
const CACHE_TTL = 90 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const memoryCache = new Map<string, { cachedAt: number; result: ZipLookupResult }>();
const inFlightLookups = new Map<string, Promise<ZipLookupResult>>();

export class ZipLookupSequence {
  private sequence = 0;

  begin(): number {
    this.sequence += 1;
    return this.sequence;
  }

  invalidate(): void {
    this.sequence += 1;
  }

  isCurrent(sequence: number): boolean {
    return this.sequence === sequence;
  }
}

export function normalizeUSZip(value: string): string | null {
  const zip = value.trim();
  const match = zip.match(/^(\d{5})(?:-\d{4})?$/);
  return match?.[1] ?? null;
}

function isZipPlace(value: unknown): value is ZipPlace {
  if (!value || typeof value !== "object") return false;
  const place = value as Partial<ZipPlace>;
  return typeof place.city === "string" && typeof place.state === "string"
    && typeof place.stateAbbreviation === "string" && typeof place.latitude === "number"
    && typeof place.longitude === "number" && Number.isFinite(place.latitude) && Number.isFinite(place.longitude);
}

function cachedResult(zip: string, storage?: ZipLookupStorage, now = Date.now()): ZipLookupResult | null {
  const memory = memoryCache.get(zip);
  if (memory && now - memory.cachedAt >= 0 && now - memory.cachedAt < CACHE_TTL) return memory.result;
  try {
    const raw = storage?.getItem(CACHE_KEY) ?? (typeof localStorage === "undefined" ? null : localStorage.getItem(CACHE_KEY));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const item = (parsed as Record<string, unknown>)[zip] as { cachedAt?: unknown; result?: unknown } | undefined;
    if (typeof item?.cachedAt !== "number" || now - item.cachedAt < 0 || now - item.cachedAt >= CACHE_TTL || !item.result || typeof item.result !== "object") return null;
    const result = item.result as Partial<ZipLookupResult>;
    if (result.zip !== zip || !Array.isArray(result.places) || !result.places.length || !result.places.every(isZipPlace)) return null;
    const valid = { zip, places: result.places };
    memoryCache.set(zip, { cachedAt: item.cachedAt, result: valid });
    return valid;
  } catch {
    return null;
  }
}

function saveCachedResult(result: ZipLookupResult, storage?: ZipLookupStorage, now = Date.now()): void {
  memoryCache.set(result.zip, { cachedAt: now, result });
  if (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  try {
    const target = storage ?? (typeof localStorage === "undefined" ? undefined : localStorage);
    if (!target) return;
    const raw = target.getItem(CACHE_KEY);
    const cache = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    cache[result.zip] = { cachedAt: now, result };
    const keys = Object.keys(cache);
    for (const oldKey of keys.slice(0, Math.max(0, keys.length - MAX_CACHE_ENTRIES))) delete cache[oldKey];
    target.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // A successful in-memory lookup remains usable when persistent storage is unavailable.
  }
}

function parseZipResponse(zip: string, value: unknown): ZipLookupResult {
  if (!value || typeof value !== "object") throw new Error("ZIP lookup returned an invalid response.");
  const response = value as { "post code"?: unknown; places?: unknown; "country abbreviation"?: unknown };
  if (response["country abbreviation"] !== "US" || response["post code"] !== zip || !Array.isArray(response.places)) {
    throw new Error("ZIP lookup returned an invalid response.");
  }
  const places = response.places.map((item) => {
    if (!item || typeof item !== "object") return null;
    const place = item as Record<string, unknown>;
    const latitude = Number(place.latitude);
    const longitude = Number(place.longitude);
    if (typeof place["place name"] !== "string" || typeof place.state !== "string"
      || typeof place["state abbreviation"] !== "string" || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return {
      city: place["place name"],
      state: place.state,
      stateAbbreviation: place["state abbreviation"],
      latitude,
      longitude,
    };
  }).filter((place): place is ZipPlace => Boolean(place));
  if (!places.length) throw new Error("ZIP lookup returned no city or state information.");
  return { zip, places };
}

export async function lookupUSZip(
  input: string,
  options: { fetcher?: ZipLookupFetcher; storage?: ZipLookupStorage; now?: number } = {},
): Promise<ZipLookupResult> {
  const zip = normalizeUSZip(input);
  if (!zip) throw new Error("Enter a valid five-digit US ZIP code.");
  const now = options.now ?? Date.now();
  const cached = cachedResult(zip, options.storage, now);
  if (cached) return cached;
  const active = inFlightLookups.get(zip);
  if (active) return active;

  const fetcher = options.fetcher ?? fetch;
  const promise = (async () => {
    const response = await fetcher(`https://api.zippopotam.us/us/${zip}`, {
      signal: AbortSignal.timeout(8_000),
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(response.status === 404 ? "ZIP code was not found. Enter the city and state manually." : `ZIP lookup failed (${response.status}).`);
    const result = parseZipResponse(zip, await response.json());
    saveCachedResult(result, options.storage, now);
    return result;
  })();
  inFlightLookups.set(zip, promise);
  try {
    return await promise;
  } finally {
    if (inFlightLookups.get(zip) === promise) inFlightLookups.delete(zip);
  }
}

export function clearZipLookupMemoryCache(): void {
  memoryCache.clear();
}
