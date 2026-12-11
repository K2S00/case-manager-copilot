import { emptyAppData, type AppearancePreferences, type AppTheme, type DisplayMode, type SolarPhase, type WeatherMode, type WeatherState } from "../types";

export const themeOptions: { value: AppTheme; label: string; description: string }[] = [
  { value: "professional", label: "Professional", description: "Clean, calm clinical workspace" },
  { value: "cozy", label: "Cozy", description: "Warm parchment and sage" },
  { value: "future", label: "Future", description: "Quiet graphite and glass" },
  { value: "atmosphere", label: "Atmosphere", description: "Adaptive local weather and light" },
];
export const displayModes: DisplayMode[] = ["light", "dark", "system"];
export const manualWeatherOptions: { value: WeatherState; label: string }[] = [
  { value: "sunny", label: "Sunny / Clear" },
  { value: "rain", label: "Rain" },
  { value: "thunderstorms", label: "Thunderstorm" },
  { value: "snow", label: "Snow" },
  { value: "fog", label: "Fog" },
  { value: "overcast", label: "Overcast" },
];
export const solarPhaseOptions: { value: SolarPhase; label: string }[] = [
  { value: "dawn", label: "Dawn / Sunrise" },
  { value: "daytime", label: "Daytime" },
  { value: "golden-hour", label: "Golden hour" },
  { value: "twilight", label: "Sunset / Twilight" },
  { value: "nighttime", label: "Nighttime" },
];
export const defaultAppearance: AppearancePreferences = emptyAppData.preferences.appearance;
const legacySolarPhases: Record<string, SolarPhase> = { sunrise: "dawn", sunset: "twilight", nighttime: "nighttime" };

export function normalizeAppearance(value: unknown): AppearancePreferences {
  if (!value || typeof value !== "object") return { ...defaultAppearance };
  const settings = value as Partial<AppearancePreferences>;
  const legacySolar = settings.weatherMode === "manual" ? legacySolarPhases[String(settings.manualWeather)] : undefined;
  return {
    theme: themeOptions.some((option) => option.value === settings.theme) ? settings.theme as AppTheme : defaultAppearance.theme,
    mode: displayModes.includes(settings.mode as DisplayMode) ? settings.mode as DisplayMode : defaultAppearance.mode,
    highContrast: typeof settings.highContrast === "boolean" ? settings.highContrast : defaultAppearance.highContrast,
    reducedMotion: typeof settings.reducedMotion === "boolean" ? settings.reducedMotion : defaultAppearance.reducedMotion,
    weatherAnimations: typeof settings.weatherAnimations === "boolean" ? settings.weatherAnimations : defaultAppearance.weatherAnimations,
    weatherMode: (settings.weatherMode === "manual" || settings.weatherMode === "automatic" ? settings.weatherMode : defaultAppearance.weatherMode) as WeatherMode,
    manualWeather: manualWeatherOptions.some((option) => option.value === settings.manualWeather) ? settings.manualWeather as WeatherState : defaultAppearance.manualWeather,
    solarMode: (settings.solarMode === "manual" || settings.solarMode === "automatic" ? settings.solarMode : legacySolar ? "manual" : defaultAppearance.solarMode) as WeatherMode,
    manualSolar: solarPhaseOptions.some((option) => option.value === settings.manualSolar) ? settings.manualSolar as SolarPhase : legacySolar ?? defaultAppearance.manualSolar,
  };
}
