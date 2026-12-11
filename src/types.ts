export const categories = [
  "Primary care",
  "Specialists",
  "Medication assistance",
  "Transportation",
  "Dental",
  "Behavioral health",
  "Home health & DME",
  "Housing / shelter",
  "Food assistance",
  "Legal aid",
] as const;

export type Category = (typeof categories)[number];
export type InsuranceType = "Any coverage" | "Medicare" | "Medicare Advantage" | "Medicaid" | "Commercial" | "Dual eligible" | "Uninsured" | "Self-pay";
export type Resource = {
  id: string;
  name: string;
  category: Category;
  description: string;
  website: string;
  phone: string;
  coverage: string[];
  tags: string[];
  locationHint: string;
  source: string;
  verifiedAt: string;
  national?: boolean;
  address?: string;
  city?: string;
  state?: string;
  npi?: string;
};
export type SavedResource = { resourceId: string; savedAt: string; rating: number; notes: string; trusted: boolean; resource?: Resource };
export type PortfolioCoverage = Exclude<InsuranceType, "Any coverage">;
export type PortfolioStatus = "Referred" | "Approved" | "Completed" | "Denied";
export type PortfolioResourceLink = {
  id: string;
  resource: Resource;
  status: PortfolioStatus;
  outcomeNotes: string;
  attachedAt: string;
};
export type PatientPortfolio = {
  id: string;
  referenceCode: string;
  city: string;
  state: string;
  coverageType: PortfolioCoverage;
  plan: string;
  clinicalNeeds: string[];
  resources: PortfolioResourceLink[];
  createdAt: string;
  updatedAt: string;
};
export type PatientPortfolioDraft = Omit<PatientPortfolio, "id" | "referenceCode" | "resources" | "createdAt" | "updatedAt">;
export type AppTheme = "professional" | "cozy" | "future" | "atmosphere";
export type DisplayMode = "light" | "dark" | "system";
export type WeatherState = "sunny" | "rain" | "thunderstorms" | "snow" | "fog" | "overcast";
export type SolarPhase = "dawn" | "daytime" | "golden-hour" | "twilight" | "nighttime";
export type WeatherMode = "automatic" | "manual";
export type WeatherLocationMode = "auto" | "manual";
export type LocationPermissionStatus = "unknown" | "prompt" | "granted" | "denied" | "unavailable";
export type AppearancePreferences = {
  theme: AppTheme;
  mode: DisplayMode;
  highContrast: boolean;
  reducedMotion: boolean;
  weatherAnimations: boolean;
  weatherMode: WeatherMode;
  manualWeather: WeatherState;
  solarMode: WeatherMode;
  manualSolar: SolarPhase;
};
export type WeatherLocation =
  | { kind: "place"; city: string; state: string; zip: string; coordinates?: { latitude: number; longitude: number } }
  | { kind: "coordinates"; latitude: number; longitude: number };
export type AppData = {
  saved: SavedResource[];
  recentSearches: string[];
  preferences: { defaultLocation: string; defaultInsurance: InsuranceType; appearance: AppearancePreferences };
};
export type SearchCriteria = {
  location: string;
  zip: string;
  city: string;
  state: string;
  county: string;
  radius: number;
  insurance: InsuranceType;
  plan: string;
  category: Category | "All categories";
  accessibility: string[];
  language: string;
  telehealth: boolean;
  slidingScale: boolean;
  acceptingPatients: boolean;
  eligibility: string;
};
export const defaultCriteria: SearchCriteria = {
  location: "", zip: "", city: "", state: "", county: "", radius: 25, insurance: "Any coverage", plan: "", category: "All categories",
  accessibility: [], language: "", telehealth: false, slidingScale: false, acceptingPatients: false, eligibility: "",
};
export const emptyAppData: AppData = {
  saved: [], recentSearches: [], preferences: {
    defaultLocation: "", defaultInsurance: "Any coverage",
    appearance: { theme: "professional", mode: "light", highContrast: false, reducedMotion: false, weatherAnimations: false, weatherMode: "automatic", manualWeather: "sunny", solarMode: "automatic", manualSolar: "daytime" },
  },
};
