import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { lookupUSZip, normalizeUSZip, ZipLookupSequence, type ZipPlace } from "../lib/zip";

export default function ZipLocationFields({ zip, city, state, onZipChange, onCityChange, onStateChange, onPlaceSelected, onLookupLoadingChange, lookupEnabled = false, zipLabel = "ZIP CODE", cityLabel = "CITY", stateLabel = "STATE" }: {
  zip: string;
  city: string;
  state: string;
  onZipChange: (value: string) => void;
  onCityChange: (value: string) => void;
  onStateChange: (value: string) => void;
  onPlaceSelected?: (place: ZipPlace, zip: string) => void;
  onLookupLoadingChange?: (loading: boolean) => void;
  lookupEnabled?: boolean;
  zipLabel?: string;
  cityLabel?: string;
  stateLabel?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [places, setPlaces] = useState<ZipPlace[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const sequence = useRef(new ZipLookupSequence());
  const manualEdits = useRef(0);
  const zipKey = normalizeUSZip(zip);
  const onCityChangeRef = useRef(onCityChange);
  const onStateChangeRef = useRef(onStateChange);
  const onPlaceSelectedRef = useRef(onPlaceSelected);
  const onLookupLoadingChangeRef = useRef(onLookupLoadingChange);
  onCityChangeRef.current = onCityChange;
  onStateChangeRef.current = onStateChange;
  onPlaceSelectedRef.current = onPlaceSelected;
  onLookupLoadingChangeRef.current = onLookupLoadingChange;

  useEffect(() => {
    const request = sequence.current.begin();
    const editVersion = manualEdits.current;
    setPlaces([]);
    setSelectedIndex(0);
    setError("");
    if (!zipKey) {
      setLoading(false);
      onLookupLoadingChangeRef.current?.(false);
      return () => sequence.current.invalidate();
    }
    if (!lookupEnabled) {
      setLoading(false);
      onLookupLoadingChangeRef.current?.(false);
      setError("Automatic ZIP lookup is disabled for this deployment. Enter city and state manually.");
      return () => sequence.current.invalidate();
    }

    setLoading(true);
    onLookupLoadingChangeRef.current?.(true);
    void lookupUSZip(zipKey).then((result) => {
      if (!sequence.current.isCurrent(request)) return;
      setPlaces(result.places);
      setLoading(false);
      onLookupLoadingChangeRef.current?.(false);
      if (editVersion === manualEdits.current) selectPlace(result.places[0], zipKey);
    }).catch((reason: unknown) => {
      if (!sequence.current.isCurrent(request)) return;
      setLoading(false);
      onLookupLoadingChangeRef.current?.(false);
      setError(reason instanceof Error ? reason.message : "ZIP lookup failed. Enter the city and state manually.");
    });
    return () => sequence.current.invalidate();
  }, [lookupEnabled, zipKey]);

  function selectPlace(place: ZipPlace, resolvedZip: string) {
    onCityChangeRef.current(place.city);
    onStateChangeRef.current(place.stateAbbreviation);
    onPlaceSelectedRef.current?.(place, resolvedZip);
  }

  function changeCity(value: string) {
    manualEdits.current++;
    onCityChange(value);
  }

  function changeState(value: string) {
    manualEdits.current++;
    onStateChange(value);
  }

  function selectAlternative(value: string) {
    const index = Number(value);
    const place = places[index];
    if (!place || !zipKey) return;
    setSelectedIndex(index);
    manualEdits.current++;
    selectPlace(place, zipKey);
  }

  return <>
    <label className="field"><span>{zipLabel}</span><input value={zip} onChange={(event) => onZipChange(event.target.value)} placeholder="e.g. 02138" inputMode="numeric" autoComplete="postal-code" maxLength={5} /></label>
    <label className="field"><span>{cityLabel}</span><input value={city} onChange={(event) => changeCity(event.target.value)} placeholder="City" autoComplete="address-level2" maxLength={80} /></label>
    <label className="field"><span>{stateLabel}</span><input value={state} onChange={(event) => changeState(event.target.value)} placeholder="State" autoComplete="address-level1" maxLength={2} /></label>
    {(loading || error || places.length > 1) && <div className="zip-lookup-feedback" aria-live="polite">
      {loading && <span><LoaderCircle size={13} className="spin" /> Looking up ZIP code…</span>}
      {error && <span className="zip-lookup-error">{error}</span>}
      {places.length > 1 && <label className="field"><span>ALTERNATE ZIP CITIES</span><select value={selectedIndex} onChange={(event) => selectAlternative(event.target.value)}>{places.map((place, index) => <option key={`${place.city}-${place.stateAbbreviation}-${index}`} value={index}>{place.city}, {place.stateAbbreviation}{index === 0 ? " · preferred postal city" : ""}</option>)}</select></label>}
    </div>}
  </>;
}
