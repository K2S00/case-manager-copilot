import { emptyAppData, type AppData, type SavedResource } from "../types";
import { isPatientPortfolio } from "./portfolio";
import { normalizeAppearance } from "./appearance";

const KEY = "case-manager-copilot:data:v1";
const PORTFOLIOS_KEY = "case-manager-copilot:portfolios:v1";
function validSaved(value: unknown): value is SavedResource {
  if (!value || typeof value !== "object") return false;
  const saved = value as Partial<SavedResource>;
  return typeof saved.resourceId === "string" && typeof saved.savedAt === "string"
    && typeof saved.rating === "number" && typeof saved.notes === "string" && typeof saved.trusted === "boolean";
}
export function loadAppData(): AppData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(emptyAppData);
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return structuredClone(emptyAppData);
    const data = parsed as Partial<AppData>;
    return {
      saved: Array.isArray(data.saved) ? data.saved.filter(validSaved) : [],
      recentSearches: Array.isArray(data.recentSearches) ? data.recentSearches.filter((item): item is string => typeof item === "string").slice(0, 8) : [],
      preferences: {
        defaultLocation: "",
        defaultInsurance: data.preferences?.defaultInsurance ?? "Any coverage",
        appearance: normalizeAppearance(data.preferences?.appearance),
      },
    };
  } catch {
    return structuredClone(emptyAppData);
  }
}
export function saveAppData(data: AppData): void {
  localStorage.setItem(KEY, JSON.stringify({ ...data, preferences: { ...data.preferences, defaultLocation: "" } }));
}
export function loadPortfolios() {
  try {
    const raw = localStorage.getItem(PORTFOLIOS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPatientPortfolio) : [];
  } catch {
    return [];
  }
}
export function savePortfolios(portfolios: unknown[]): void {
  localStorage.setItem(PORTFOLIOS_KEY, JSON.stringify(portfolios));
}
