import type { AppData, PatientPortfolio, Resource, SearchCriteria } from "../types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers }, credentials: "same-origin" });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return body as T;
}
export type Account = { id: string; email: string };
export type DeploymentConfig = {
  publicAccountsEnabled: boolean;
  liveWeatherEnabled: boolean;
  nppesLookupsEnabled: boolean;
  zipLookupEnabled: boolean;
  workersAiEnabled: boolean;
};
function isDeploymentConfig(value: unknown): value is DeploymentConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  return ["publicAccountsEnabled", "liveWeatherEnabled", "nppesLookupsEnabled", "zipLookupEnabled", "workersAiEnabled"]
    .every((key) => typeof config[key] === "boolean");
}
export async function getDeploymentConfig(): Promise<DeploymentConfig> {
  const config = await request<unknown>("/api/config");
  if (!isDeploymentConfig(config)) throw new Error("The deployment returned invalid feature settings.");
  return config;
}
export const register = (email: string, pin: string) => request<Account>("/api/auth/register", { method: "POST", body: JSON.stringify({ email, pin }) });
export const login = (email: string, pin: string) => request<Account>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, pin }) });
export const logout = () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST", body: "{}" });
export const currentAccount = () => request<{ account: Account | null }>("/api/auth/me");
export const pullCloudData = () => request<{ data: AppData; updatedAt: string | null }>("/api/sync");
export const pushCloudData = (data: AppData) => request<{ ok: boolean }>("/api/sync", { method: "PUT", body: JSON.stringify({ data }) });
export const pullPortfolios = () => request<{ portfolios: PatientPortfolio[] }>("/api/portfolios");
export const pushPortfolios = (portfolios: PatientPortfolio[]) =>
  request<{ ok: boolean }>("/api/portfolios", { method: "PUT", body: JSON.stringify({ portfolios }) });
export const searchDirectory = (criteria: SearchCriteria, query: string) =>
  request<{ resources: Resource[]; providers: Resource[]; providerError?: string }>("/api/search", { method: "POST", body: JSON.stringify({ criteria, query }) });
export const askAssistant = (query: string, criteria: SearchCriteria) =>
  request<{ answer: string; criteria: SearchCriteria; ai: boolean; aiWarning?: string }>("/api/assistant", { method: "POST", body: JSON.stringify({ query, criteria }) });
