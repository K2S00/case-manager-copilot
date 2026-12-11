import { useEffect, useRef, useState, type FormEvent } from "react";
import { CloudSun, Contrast, MapPin, Moon, Palette, Sun, X } from "lucide-react";
import { displayModes, manualWeatherOptions, solarPhaseOptions, themeOptions } from "../lib/appearance";
import { requestBrowserWeatherLocation, type WeatherLocationSettings } from "../lib/weather";
import type { AppearancePreferences, LocationPermissionStatus, WeatherLocation, WeatherLocationMode } from "../types";
import type { ZipPlace } from "../lib/zip";
import ZipLocationFields from "./ZipLocationFields";

function locationLabel(location: WeatherLocation | null): string {
  if (!location) return "No location saved";
  if (location.kind === "coordinates") return `Approx. location · ${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}`;
  const place = [location.city, location.state].filter(Boolean).join(", ");
  return location.zip ? `${place || location.zip} · ${location.zip}` : place;
}

function permissionLabel(status: LocationPermissionStatus): string {
  if (status === "denied") return "Denied";
  if (status === "granted") return "Granted";
  if (status === "prompt") return "Not yet granted";
  if (status === "unavailable") return "Permission status unavailable";
  return "Not checked";
}

export default function AppearanceSettingsDialog({ settings, weatherLocation, locationSettings, weatherStatus, solarStatus, weatherUpdatedAt, weatherError, liveWeatherEnabled, zipLookupEnabled, onChange, onLocationModeChange, onSaveManualLocation, onSaveAutomaticLocation, onPermissionStatus, onClearLocation, onClose }: {
  settings: AppearancePreferences;
  weatherLocation: WeatherLocation | null;
  locationSettings: WeatherLocationSettings;
  weatherStatus: string;
  solarStatus: string;
  weatherUpdatedAt: number | null;
  weatherError: string;
  liveWeatherEnabled: boolean;
  zipLookupEnabled: boolean;
  onChange: (settings: AppearancePreferences) => void;
  onLocationModeChange: (mode: WeatherLocationMode) => void;
  onSaveManualLocation: (location: WeatherLocation) => void;
  onSaveAutomaticLocation: (location: WeatherLocation, forceRefresh: boolean) => void;
  onPermissionStatus: (status: LocationPermissionStatus) => void;
  onClearLocation: () => void;
  onClose: () => void;
}) {
  const manualLocation = locationSettings.manualLocation?.kind === "place" ? locationSettings.manualLocation : null;
  const [city, setCity] = useState(manualLocation?.city ?? "");
  const [state, setState] = useState(manualLocation?.state ?? "");
  const [zip, setZip] = useState(manualLocation?.zip ?? "");
  const [locationError, setLocationError] = useState("");
  const [busy, setBusy] = useState(false);
  const [zipLookupLoading, setZipLookupLoading] = useState(false);
  const [zipMatch, setZipMatch] = useState<{ zip: string; place: ZipPlace } | null>(null);
  const locationOperation = useRef(0);

  useEffect(() => () => { locationOperation.current++; }, []);

  function update<K extends keyof AppearancePreferences>(key: K, value: AppearancePreferences[K]) {
    onChange({ ...settings, [key]: value });
  }

  function changeLocationMode(mode: WeatherLocationMode) {
    locationOperation.current++;
    setBusy(false);
    setLocationError("");
    onLocationModeChange(mode);
  }

  function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocationError("");
    const cleanZip = zip.replace(/\D/g, "").slice(0, 5);
    if (!cleanZip && (!city.trim() || state.trim().length !== 2)) {
      setLocationError("Enter a city and two-letter state, or a ZIP code.");
      return;
    }
    const matchingPlace = zipMatch?.zip === cleanZip && zipMatch.place.city === city.trim()
      && zipMatch.place.stateAbbreviation === state.trim().toUpperCase() ? zipMatch.place : null;
    onSaveManualLocation({
      kind: "place",
      city: city.trim().slice(0, 80),
      state: state.trim().toUpperCase().slice(0, 2),
      zip: cleanZip,
      ...(matchingPlace ? { coordinates: { latitude: matchingPlace.latitude, longitude: matchingPlace.longitude } } : {}),
    });
  }

  async function useCurrentLocation() {
    if (!navigator.geolocation) {
      setLocationError("Browser location is unavailable. Enter a city/state or ZIP instead.");
      onPermissionStatus("unavailable");
      return;
    }
    const operation = ++locationOperation.current;
    setBusy(true);
    setLocationError("");
    const pendingLocation = requestBrowserWeatherLocation(navigator.geolocation, { maximumAge: 0, timeout: 10_000 });
    try {
      const location = await pendingLocation;
      if (operation !== locationOperation.current) return;
      onPermissionStatus("granted");
      onSaveAutomaticLocation(location, true);
    } catch (reason) {
      if (operation !== locationOperation.current) return;
      const denied = reason instanceof Error && reason.message.includes("permission was denied");
      onPermissionStatus(denied ? "denied" : "unavailable");
      setLocationError(denied
        ? "Location access is denied. Change this site's location permission in your browser settings, then try again."
        : reason instanceof Error ? reason.message : "Could not read your current location. Enter a city/state or ZIP instead.");
    } finally {
      if (operation === locationOperation.current) setBusy(false);
    }
  }

  function clearLocation() {
    locationOperation.current++;
    setBusy(false);
    setLocationError("");
    setCity("");
    setState("");
    setZip("");
    setZipMatch(null);
    onClearLocation();
  }

  function applyZipPlace(place: ZipPlace, resolvedZip: string) {
    setZipMatch({ zip: resolvedZip, place });
    onSaveManualLocation({
      kind: "place",
      city: place.city,
      state: place.stateAbbreviation,
      zip: resolvedZip,
      coordinates: { latitude: place.latitude, longitude: place.longitude },
    });
  }

  const selectedWeather = settings.weatherMode === "automatic" && liveWeatherEnabled ? "live" : settings.manualWeather;
  const selectedSolar = settings.solarMode === "automatic" && liveWeatherEnabled ? "live" : settings.manualSolar;
  const needsLiveLocation = liveWeatherEnabled && (settings.weatherMode === "automatic" || settings.solarMode === "automatic");
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="appearance-modal" role="dialog" aria-modal="true" aria-labelledby="appearance-title">
      <button className="modal-close" onClick={onClose} aria-label="Close appearance settings"><X size={19} /></button>
      <div className="appearance-modal-heading"><div className="auth-mark"><Palette size={20} /></div><div><div className="section-kicker">PERSONALIZE YOUR WORKSPACE</div><h2 id="appearance-title">Appearance & accessibility</h2></div></div>
      <label className="appearance-setting-label" htmlFor="theme-setting">Workspace theme</label>
      <div className="theme-choice-grid" id="theme-setting">{themeOptions.map((option) => <button key={option.value} className={`theme-choice theme-choice-${option.value} ${settings.theme === option.value ? "chosen" : ""}`} onClick={() => update("theme", option.value)} aria-pressed={settings.theme === option.value}><span className="theme-swatch" /><span><strong>{option.label}</strong><small>{option.description}</small></span></button>)}</div>
      <div className="appearance-setting-label">Light and dark appearance</div>
      <div className="mode-choice-row">{displayModes.map((mode) => <button key={mode} className={`mode-choice ${settings.mode === mode ? "selected" : ""}`} onClick={() => update("mode", mode)} aria-pressed={settings.mode === mode}>{mode === "dark" ? <Moon size={15} /> : <Sun size={15} />}{mode === "system" ? "System" : mode[0].toUpperCase() + mode.slice(1)}</button>)}</div>
      <div className="accessibility-settings">
        <label><span className="accessibility-icon"><Contrast size={15} /></span><span><strong>High contrast</strong><small>Increase text, control, and focus contrast in any theme.</small></span><input type="checkbox" checked={settings.highContrast} onChange={(event) => update("highContrast", event.target.checked)} /></label>
        <label><span className="accessibility-icon"><Moon size={15} /></span><span><strong>Reduced motion</strong><small>Limit decorative transitions and atmospheric movement.</small></span><input type="checkbox" checked={settings.reducedMotion} onChange={(event) => update("reducedMotion", event.target.checked)} /></label>
        <label><span className="accessibility-icon"><CloudSun size={15} /></span><span><strong>Weather animations</strong><small>Optional and subtle; disabled whenever reduced motion is active.</small></span><input type="checkbox" checked={settings.weatherAnimations} onChange={(event) => update("weatherAnimations", event.target.checked)} disabled={settings.reducedMotion} /></label>
      </div>
      {settings.theme === "atmosphere" && <div className="weather-settings">
        <div className="weather-section-heading"><div><strong>Atmosphere previews</strong><small>Solar phase and weather can be previewed independently.</small></div><CloudSun size={17} /></div>
        <label className="field"><span>SOLAR PHASE</span><select value={selectedSolar} onChange={(event) => {
          if (event.target.value === "live") update("solarMode", "automatic");
          else onChange({ ...settings, solarMode: "manual", manualSolar: event.target.value as AppearancePreferences["manualSolar"] });
        }}><option value="live" disabled={!liveWeatherEnabled}>Live</option>{solarPhaseOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label className="field"><span>WEATHER</span><select value={selectedWeather} onChange={(event) => {
          if (event.target.value === "live") update("weatherMode", "automatic");
          else onChange({ ...settings, weatherMode: "manual", manualWeather: event.target.value as AppearancePreferences["manualWeather"] });
        }}><option value="live" disabled={!liveWeatherEnabled}>Live</option>{manualWeatherOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        {(settings.solarMode === "manual" || settings.weatherMode === "manual") && <div className="manual-preview-note"><CloudSun size={14} /> Manual solar and weather previews are independent and do not request live data for the previewed setting.</div>}

        {!liveWeatherEnabled && <div className="manual-preview-note"><CloudSun size={14} /> Live weather and location requests are disabled for this deployment. Manual previews remain available without location access.</div>}
        {liveWeatherEnabled && <div className="weather-location-panel">
          <div className="weather-section-heading"><div><strong>Weather location</strong><small>Optional; never uses patient or search locations.</small></div><MapPin size={17} /></div>
          <div className="location-mode-switch" role="group" aria-label="Weather location mode">
            <button type="button" className={locationSettings.mode === "auto" ? "selected" : ""} aria-pressed={locationSettings.mode === "auto"} onClick={() => changeLocationMode("auto")}>Automatic — Use My Current Location</button>
            <button type="button" className={locationSettings.mode === "manual" ? "selected" : ""} aria-pressed={locationSettings.mode === "manual"} onClick={() => changeLocationMode("manual")}>Manual — Enter City or ZIP Code</button>
          </div>
          <div className="location-current"><strong>Current detected or configured location</strong><span>{locationLabel(weatherLocation)}</span></div>
          <div className="location-permission"><strong>Location permission: {permissionLabel(locationSettings.permissionStatus)}</strong>
            {locationSettings.permissionStatus === "denied" && <small>Location is blocked. Change this site's permission in your browser settings. No automatic location request will be made while permission is denied.</small>}
            {(locationSettings.permissionStatus === "prompt" || locationSettings.permissionStatus === "unavailable" || locationSettings.permissionStatus === "unknown") && <small>Automatic detection will not prompt on its own. Use the location button to request access explicitly.</small>}
          </div>
          {locationSettings.mode === "auto" && <div className="weather-location-actions">
            <button type="button" className="button button-outline button-small" onClick={() => void useCurrentLocation()} disabled={busy}>{busy ? "Finding location…" : "Use My Current Location"}</button>
            <button type="button" className="button button-outline button-small" onClick={() => void useCurrentLocation()} disabled={busy || !locationSettings.automaticLocation}>{busy ? "Refreshing…" : "Refresh My Location"}</button>
          </div>}
          {locationSettings.mode === "manual" && <form className="weather-location-form" onSubmit={saveLocation}>
            <ZipLocationFields
              zip={zip}
              city={city}
              state={state}
              zipLabel="ZIP CODE"
              onZipChange={(value) => {
                const nextZip = value.replace(/\D/g, "").slice(0, 5);
                setZip(nextZip);
                if (nextZip !== zipMatch?.zip) setZipMatch(null);
              }}
              onCityChange={setCity}
              onStateChange={(value) => setState(value.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase())}
              lookupEnabled={zipLookupEnabled}
              onPlaceSelected={applyZipPlace}
              onLookupLoadingChange={setZipLookupLoading}
            />
            <div className="weather-location-actions"><button className="button button-primary button-small" type="submit" disabled={zipLookupLoading}>Save City or ZIP</button></div>
          </form>}
          {locationError && <p className="weather-error" role="alert">{locationError}</p>}
          {weatherUpdatedAt && <p className="weather-status">Last successful weather update: {new Date(weatherUpdatedAt).toLocaleString()}</p>}
          {needsLiveLocation && (weatherStatus || solarStatus || weatherError) && <p className={weatherError ? "weather-error" : "weather-status"}>{weatherError || [weatherStatus, solarStatus].filter(Boolean).join(" · ")}</p>}
          <button type="button" className="remove-weather-location" onClick={clearLocation}>Clear Saved Location</button>
          {needsLiveLocation && <a className="weather-attribution" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Weather and solar data by Open-Meteo.com</a>}
        </div>}
      </div>}
      <div className="appearance-footer"><span>Theme and accessibility settings sync with your account. Weather location stays on this device only.</span><button className="button button-outline" onClick={onClose}>Done</button></div>
    </section>
  </div>;
}
