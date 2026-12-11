import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { defaultCriteria } from "../src/types";

function makeRequest(path: string, method = "GET", body?: unknown): Request {
  return new Request(`https://demo.example${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeEnv(overrides: Record<string, unknown> = {}) {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response("Not found", { status: 404 })) },
    ...overrides,
  } as Parameters<typeof worker.fetch>[1];
}

describe("Public Demo Mode safeguards", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports all optional integrations disabled by default", async () => {
    const response = await worker.fetch(makeRequest("/api/config"), makeEnv());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      publicAccountsEnabled: false,
      liveWeatherEnabled: false,
      nppesLookupsEnabled: false,
      zipLookupEnabled: false,
      workersAiEnabled: false,
    });
  });

  it.each([
    ["/api/auth/register", "POST"],
    ["/api/auth/login", "POST"],
    ["/api/auth/logout", "POST"],
    ["/api/auth/me", "GET"],
    ["/api/sync", "GET"],
    ["/api/sync", "PUT"],
    ["/api/portfolios", "GET"],
    ["/api/portfolios", "PUT"],
    ["/api/auth/login", "OPTIONS"],
  ])("rejects direct request to %s (%s) while public accounts are disabled", async (path, method) => {
    const response = await worker.fetch(makeRequest(path, method), makeEnv());
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/disabled for this public demo/i);
  });

  it("fails clearly when accounts are enabled without D1", async () => {
    const response = await worker.fetch(makeRequest("/api/auth/me"), makeEnv({ ENABLE_PUBLIC_ACCOUNTS: "true" }));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/configured D1 database/i);
    const config = await worker.fetch(makeRequest("/api/config"), makeEnv({ ENABLE_PUBLIC_ACCOUNTS: "true" }));
    expect((await config.json()).publicAccountsEnabled).toBe(false);
  });

  it("searches the bundled directory without D1 and does not request NPPES", async () => {
    const externalFetch = vi.spyOn(globalThis, "fetch");
    const response = await worker.fetch(makeRequest("/api/search", "POST", {
      query: "food assistance",
      criteria: { ...defaultCriteria, category: "Food assistance" },
    }), makeEnv());
    const payload = await response.json() as { resources: Array<{ category: string }>; providers: unknown[]; providerError: string };
    expect(response.status).toBe(200);
    expect(payload.resources.length).toBeGreaterThan(0);
    expect(payload.resources.every((resource) => resource.category === "Food assistance")).toBe(true);
    expect(payload.providers).toEqual([]);
    expect(payload.providerError).toMatch(/NPPES lookups are disabled/i);
    expect(externalFetch).not.toHaveBeenCalled();
  });

  it("does not call Workers AI when its feature flag is disabled", async () => {
    const run = vi.fn();
    const response = await worker.fetch(makeRequest("/api/assistant", "POST", {
      query: "Find transportation assistance",
      criteria: defaultCriteria,
    }), makeEnv({
      AI: { run },
      ENABLE_WORKERS_AI: "false",
    }));
    const payload = await response.json() as { ai: boolean; aiWarning?: string };
    expect(response.status).toBe(200);
    expect(payload.ai).toBe(false);
    expect(payload.aiWarning).toMatch(/disabled/i);
    expect(run).not.toHaveBeenCalled();
  });
});
