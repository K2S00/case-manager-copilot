import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, Bookmark, Check, ChevronDown, CircleHelp,
  Clock3, ExternalLink, FolderPlus, Heart, HelpCircle, Home, LoaderCircle, LockKeyhole, MapPin, Menu,
  MessageCircle, Palette, Plus, Search, Settings2, ShieldAlert, ShieldCheck, Sparkles, Stethoscope, Star, Sun, Trash2, Truck,
  Utensils, X,
} from "lucide-react";
import { seedResources } from "./data/resources";
import AppearanceSettingsDialog from "./components/AppearanceSettingsDialog";
import ZipLocationFields from "./components/ZipLocationFields";
import { defaultAppearance, normalizeAppearance } from "./lib/appearance";
import { askAssistant, currentAccount, getDeploymentConfig, login, logout, pullCloudData, pullPortfolios, pushCloudData, pushPortfolios, register, searchDirectory, type Account, type DeploymentConfig } from "./lib/api";
import { attachPortfolioResource, createPatientPortfolio, detachPortfolioResource, portfolioCoverages, portfolioStatuses, updatePortfolioResource, validateOutcomeNote } from "./lib/portfolio";
import { inferCategory, inferInsurance, parseConversationalQuery, searchSeedResources } from "./lib/search";
import { loadAppData, loadPortfolios, saveAppData, savePortfolios } from "./lib/storage";
import {
  activeWeatherLocation, clearSavedWeatherLocation, effectiveSolarPhase, effectiveWeatherState, fetchWeather,
  loadWeatherLocationSettings, queryLocationPermission, requestBrowserWeatherLocation, saveAutomaticWeatherLocation,
  saveLocationPermissionStatus, saveManualWeatherLocation, setWeatherLocationMode, shouldFetchWeather, solarPhaseAt,
  type WeatherLocationSettings, type WeatherSnapshot,
} from "./lib/weather";
import { categories, defaultCriteria, emptyAppData, type AppData, type LocationPermissionStatus, type PatientPortfolio, type PatientPortfolioDraft, type PortfolioStatus, type InsuranceType, type Resource, type SavedResource, type SearchCriteria, type WeatherLocation, type WeatherLocationMode } from "./types";

type View = "discover" | "rolodex" | "portfolios" | "history";
const insuranceOptions: InsuranceType[] = ["Any coverage", "Medicare", "Medicare Advantage", "Medicaid", "Commercial", "Dual eligible", "Uninsured", "Self-pay"];
const disabledDeploymentConfig: DeploymentConfig = {
  publicAccountsEnabled: false,
  liveWeatherEnabled: false,
  nppesLookupsEnabled: false,
  zipLookupEnabled: false,
  workersAiEnabled: false,
};

function App() {
  const [view, setView] = useState<View>("discover");
  const [criteria, setCriteria] = useState<SearchCriteria>(() => {
    const saved = loadAppData();
    return { ...defaultCriteria, location: saved.preferences.defaultLocation, insurance: saved.preferences.defaultInsurance };
  });
  const [query, setQuery] = useState("");
  const [chatText, setChatText] = useState("");
  const [conversation, setConversation] = useState<{ role: "user" | "assistant"; text: string }[]>([]);
  const [data, setData] = useState<AppData>(loadAppData);
  const [portfolios, setPortfolios] = useState<PatientPortfolio[]>(loadPortfolios);
  const [results, setResults] = useState<Resource[]>(seedResources);
  const [providers, setProviders] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(false);
  const [assistantLoading, setAssistantLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"structured" | "conversational">("structured");
  const [account, setAccount] = useState<Account | null>(null);
  const [deploymentConfig, setDeploymentConfig] = useState<DeploymentConfig>(disabledDeploymentConfig);
  const [deploymentConfigError, setDeploymentConfigError] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPin, setAuthPin] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [expandedNote, setExpandedNote] = useState<string | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [portfolioContextActive, setPortfolioContextActive] = useState(false);
  const [attachTarget, setAttachTarget] = useState<Resource | null>(null);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [weatherLocationSettings, setWeatherLocationSettings] = useState<WeatherLocationSettings>(loadWeatherLocationSettings);
  const [weatherSnapshot, setWeatherSnapshot] = useState<WeatherSnapshot | null>(null);
  const [weatherError, setWeatherError] = useState("");
  const [solarClock, setSolarClock] = useState(Date.now);
  const weatherRequestVersion = useRef(0);
  const locationRequestVersion = useRef(0);

  useEffect(() => { saveAppData(data); }, [data]);
  useEffect(() => {
    let active = true;
    getDeploymentConfig().then((config) => {
      if (active) setDeploymentConfig(config);
    }).catch((reason: unknown) => {
      if (active) setDeploymentConfigError(`Deployment settings are unavailable; Public Demo safeguards remain active. ${reason instanceof Error ? reason.message : "Check the Worker configuration."}`);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!deploymentConfig.publicAccountsEnabled) {
      setAccount(null);
      return;
    }
    let active = true;
    currentAccount().then(async ({ account: current }) => {
      if (!active || !current) return;
      setAccount(current);
      const { data: cloudData } = await pullCloudData();
      if (!active) return;
      const mergedData = mergeData(cloudData ?? emptyAppData, loadAppData());
      setData(mergedData);
      await pushCloudData(mergedData);
      if (!active) return;
      const { portfolios: cloudPortfolios } = await pullPortfolios();
      if (!active) return;
      const merged = mergePortfolios(loadPortfolios(), cloudPortfolios);
      setPortfolios(merged);
      if (merged.length !== cloudPortfolios.length) await pushPortfolios(merged);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load your account preferences.");
    });
    return () => { active = false; };
  }, [deploymentConfig.publicAccountsEnabled]);
  useEffect(() => { savePortfolios(portfolios); }, [portfolios]);
  const appearance = data.preferences.appearance ?? defaultAppearance;
  const weatherLocation = activeWeatherLocation(weatherLocationSettings);
  useEffect(() => {
    if (!deploymentConfig.liveWeatherEnabled) {
      setWeatherSnapshot(null);
      setWeatherError("");
      return;
    }
    if (!shouldFetchWeather(appearance.theme, appearance.weatherMode, appearance.solarMode)) {
      setWeatherError("");
      return;
    }
    if (!weatherLocation) {
      setWeatherSnapshot(null);
      setWeatherError("Choose a weather location in Appearance settings to enable live solar or weather data.");
      return;
    }
    let active = true;
    const requestVersion = weatherRequestVersion.current;
    const refresh = async () => {
      try {
        const snapshot = await fetchWeather(weatherLocation);
        if (active && requestVersion === weatherRequestVersion.current) {
          setWeatherSnapshot(snapshot);
          setWeatherError("");
        }
      } catch (reason) {
        if (active && requestVersion === weatherRequestVersion.current) {
          setWeatherError(reason instanceof Error ? reason.message : "Open-Meteo data is unavailable; live Atmosphere inputs are using their fallback.");
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [deploymentConfig.liveWeatherEnabled, appearance.theme, appearance.weatherMode, appearance.solarMode, weatherLocation]);
  useEffect(() => {
    if (!deploymentConfig.liveWeatherEnabled || appearance.theme !== "atmosphere" || weatherLocationSettings.mode !== "auto"
      || appearance.weatherMode === "manual" && appearance.solarMode === "manual") return;
    let active = true;
    const requestVersion = locationRequestVersion.current;
    const refreshGrantedLocation = async () => {
      const permission = await queryLocationPermission(navigator.permissions);
      if (!active || requestVersion !== locationRequestVersion.current) return;
      try {
        setWeatherLocationSettings(saveLocationPermissionStatus(permission));
      } catch (reason) {
        setWeatherError(reason instanceof Error ? reason.message : "Could not save location permission status.");
      }
      if (permission !== "granted" || !navigator.geolocation) return;
      try {
        const location = await requestBrowserWeatherLocation(navigator.geolocation);
        if (active && requestVersion === locationRequestVersion.current) {
          setWeatherLocationSettings(saveAutomaticWeatherLocation(location));
          setWeatherError("");
        }
      } catch (reason) {
        if (active && requestVersion === locationRequestVersion.current) {
          const permissionStatus = reason instanceof Error && reason.message.includes("permission was denied") ? "denied" : "unavailable";
          try {
            setWeatherLocationSettings(saveLocationPermissionStatus(permissionStatus));
          } catch (saveReason) {
            setWeatherError(saveReason instanceof Error ? saveReason.message : "Could not save location permission status.");
          }
        }
      }
    };
    void refreshGrantedLocation();
    return () => { active = false; };
  }, [deploymentConfig.liveWeatherEnabled, appearance.theme, appearance.weatherMode, appearance.solarMode, weatherLocationSettings.mode]);
  useEffect(() => {
    if (!deploymentConfig.liveWeatherEnabled || appearance.theme !== "atmosphere" || appearance.solarMode !== "automatic") return;
    setSolarClock(Date.now());
    const timer = window.setInterval(() => setSolarClock(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, [deploymentConfig.liveWeatherEnabled, appearance.theme, appearance.solarMode]);

  const visibleResources = useMemo(() => {
    if (view === "rolodex") return data.saved.map((saved) => saved.resource ?? seedResources.find((item) => item.id === saved.resourceId) ?? results.find((item) => item.id === saved.resourceId)).filter((item): item is Resource => Boolean(item));
    if (view === "history") return [];
    return results;
  }, [data.saved, results, view]);
  const displayAppearance = deploymentConfig.liveWeatherEnabled ? appearance : { ...appearance, weatherMode: "manual" as const, solarMode: "manual" as const };
  const weatherState = effectiveWeatherState(displayAppearance, weatherSnapshot?.state ?? null, Boolean(weatherError) || !weatherLocation);
  const solarPhase = effectiveSolarPhase(
    displayAppearance,
    deploymentConfig.liveWeatherEnabled && appearance.solarMode === "automatic" && weatherSnapshot
      ? solarPhaseAt(solarClock / 1000, weatherSnapshot.sunrise, weatherSnapshot.sunset)
      : null,
  );
  const solarStatus = weatherSnapshot ? `${solarPhase.replace("-", " ")} · ${weatherSnapshot.timezone}` : "";
  const effectiveTheme = appearance.theme;
  const weatherStatus = weatherSnapshot
    ? `${weatherSnapshot.state} · ${weatherSnapshot.locationLabel} · ${Math.round(weatherSnapshot.temperature)}°C`
    : "";

  function updateCriteria<K extends keyof SearchCriteria>(key: K, value: SearchCriteria[K]) {
    setCriteria((current) => ({ ...current, [key]: value }));
  }

  function updateAppearance(nextAppearance: typeof defaultAppearance) {
    const next = { ...data, preferences: { ...data.preferences, defaultLocation: "", appearance: nextAppearance } };
    setData(next);
    if (account) pushCloudData(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not sync appearance preferences."));
  }

  function selectWeatherLocationMode(mode: WeatherLocationMode) {
    locationRequestVersion.current++;
    weatherRequestVersion.current++;
    setWeatherSnapshot(null);
    try {
      setWeatherLocationSettings(setWeatherLocationMode(mode));
      setWeatherError("");
    } catch (reason) {
      setWeatherError(reason instanceof Error ? reason.message : "Could not save your location mode.");
    }
  }

  function updateManualWeatherLocation(nextLocation: WeatherLocation) {
    locationRequestVersion.current++;
    weatherRequestVersion.current++;
    setWeatherSnapshot(null);
    try {
      setWeatherLocationSettings(saveManualWeatherLocation(nextLocation));
      setWeatherError("");
    } catch (reason) {
      setWeatherError(reason instanceof Error ? reason.message : "Could not save your manual weather location.");
    }
  }

  function updateAutomaticWeatherLocation(nextLocation: WeatherLocation, forceRefresh = false) {
    if (!deploymentConfig.liveWeatherEnabled) return;
    locationRequestVersion.current++;
    try {
      setWeatherLocationSettings(saveAutomaticWeatherLocation(nextLocation));
      setWeatherError("");
      if (forceRefresh) {
        const requestVersion = ++weatherRequestVersion.current;
        void fetchWeather(nextLocation, { forceRefresh: true }).then((snapshot) => {
          if (requestVersion === weatherRequestVersion.current) setWeatherSnapshot(snapshot);
        }).catch((reason: unknown) => {
          if (requestVersion === weatherRequestVersion.current) setWeatherError(reason instanceof Error ? reason.message : "Could not refresh Atmosphere data.");
        });
      }
    } catch (reason) {
      setWeatherError(reason instanceof Error ? reason.message : "Could not save your current location.");
    }
  }

  function updateLocationPermission(status: LocationPermissionStatus) {
    try {
      setWeatherLocationSettings(saveLocationPermissionStatus(status));
    } catch (reason) {
      setWeatherError(reason instanceof Error ? reason.message : "Could not save location permission status.");
    }
  }

  function clearWeatherLocation() {
    locationRequestVersion.current++;
    weatherRequestVersion.current++;
    try {
      setWeatherLocationSettings(clearSavedWeatherLocation());
    } catch (reason) {
      setWeatherError(reason instanceof Error ? reason.message : "Could not clear the saved weather location.");
    }
    setWeatherSnapshot(null);
    setWeatherError("");
  }

  async function runSearch(searchQuery = query, nextCriteria = criteria, trackHistory = true) {
    setQuery(searchQuery);
    setLoading(true);
    setError("");
    setView("discover");
    const offline = searchSeedResources(nextCriteria, searchQuery, [...seedResources, ...results.filter((item) => item.npi)]);
    try {
      const response = await searchDirectory(nextCriteria, searchQuery);
      setResults(response.resources.length ? response.resources : offline);
      setProviders(response.providers);
      if (response.providerError) setNotice(`Community resources loaded. Provider directory: ${response.providerError}`);
      else setNotice(response.resources.length ? `${response.resources.length} community resources${response.providers.length ? ` · ${response.providers.length} providers` : ""} found` : "Showing trusted national directories to start your local search.");
    } catch (reason) {
      setResults(offline);
      setProviders([]);
      setNotice("Showing the built-in resource directory. Optional live provider lookups are disabled or unavailable.");
      if (reason instanceof Error) setError(reason.message);
    } finally {
      setLoading(false);
    }
    if (trackHistory && searchQuery.trim()) {
      setData((current) => ({
        ...current,
        recentSearches: [searchQuery.trim(), ...current.recentSearches.filter((item) => item !== searchQuery.trim())].slice(0, 8),
        preferences: { ...current.preferences, defaultLocation: "", defaultInsurance: nextCriteria.insurance },
      }));
    }
  }

  async function submitStructured(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSearch(query, criteria);
  }

  async function sendConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = chatText.trim();
    if (!message) return;
    setChatText("");
    setConversation((items) => [...items, { role: "user", text: message }]);
    setAssistantLoading(true);
    setError("");
    let updated = parseConversationalQuery(message, criteria);
    let responseText = "";
    if (portfolioContextActive) {
      responseText = "I translated your request using local filters only. Portfolio context is not sent to AI services.";
      setNotice("Portfolio search is using local filter parsing; no portfolio details were sent to AI.");
    } else if (!deploymentConfig.workersAiEnabled) {
      responseText = "I translated your request into search filters locally. Confirm coverage, availability, and eligibility with each organization.";
      setNotice("Workers AI is disabled for this deployment; deterministic filters were used locally.");
    } else {
      try {
        const response = await askAssistant(message, defaultCriteria);
        updated = response.criteria;
        responseText = response.answer;
        if (response.aiWarning) setNotice(response.aiWarning);
      } catch (reason) {
        responseText = "I translated your request into search filters. Check the coverage, location, and eligibility details with each organization before referring.";
        setNotice(reason instanceof Error ? `Copilot is unavailable; using deterministic filters instead. ${reason.message}` : "Copilot is unavailable; using deterministic filters instead.");
      }
    }
    setCriteria(updated);
    setConversation((items) => [...items, { role: "assistant", text: responseText }]);
    setAssistantLoading(false);
    await runSearch(message, updated);
  }

  function toggleSaved(resource: Resource) {
    const exists = data.saved.some((item) => item.resourceId === resource.id);
    const saved = exists ? data.saved.filter((item) => item.resourceId !== resource.id) : [
        { resourceId: resource.id, savedAt: new Date().toISOString(), rating: 0, notes: "", trusted: false, resource },
        ...data.saved,
      ];
    const next = { ...data, saved };
    setData(next);
    if (account) pushCloudData(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not sync your Rolodex."));
  }

  function updateSaved(resourceId: string, patch: Partial<SavedResource>) {
    const next = { ...data, saved: data.saved.map((item) => item.resourceId === resourceId ? { ...item, ...patch } : item) };
    setData(next);
    if (account) pushCloudData(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not sync your Rolodex."));
  }

  function mergeData(cloud: AppData, local: AppData): AppData {
    const merged = new Map<string, SavedResource>();
    for (const item of [...cloud.saved, ...local.saved]) {
      const prior = merged.get(item.resourceId);
      merged.set(item.resourceId, prior ? {
        ...prior, rating: item.rating || prior.rating, notes: item.notes || prior.notes, trusted: item.trusted || prior.trusted,
      } : item);
    }
    return {
      saved: [...merged.values()],
      recentSearches: [...new Set([...local.recentSearches, ...cloud.recentSearches])].slice(0, 8),
      preferences: {
        defaultLocation: "",
        defaultInsurance: local.preferences.defaultInsurance !== "Any coverage" ? local.preferences.defaultInsurance : cloud.preferences.defaultInsurance,
        appearance: normalizeAppearance(JSON.stringify(local.preferences.appearance) !== JSON.stringify(defaultAppearance)
          ? local.preferences.appearance
          : cloud.preferences.appearance ?? defaultAppearance),
      },
    };
  }

  function mergePortfolios(local: PatientPortfolio[], cloud: PatientPortfolio[]): PatientPortfolio[] {
    const merged = new Map(cloud.map((portfolio) => [portfolio.id, portfolio]));
    for (const portfolio of local) {
      const previous = merged.get(portfolio.id);
      if (!previous) merged.set(portfolio.id, portfolio);
      else {
        const links = new Map([...previous.resources, ...portfolio.resources].map((link) => [link.id, link]));
        merged.set(portfolio.id, { ...previous, ...portfolio, resources: [...links.values()] });
      }
    }
    return [...merged.values()];
  }

  function commitPortfolios(next: PatientPortfolio[]) {
    setPortfolios(next);
    if (account) pushPortfolios(next).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not sync demonstration portfolios."));
  }

  function createPortfolio(draft: PatientPortfolioDraft) {
    const portfolio = createPatientPortfolio(draft);
    commitPortfolios([portfolio, ...portfolios]);
  }

  function searchWithPortfolio(portfolio: PatientPortfolio) {
    const nextCriteria: SearchCriteria = {
      ...defaultCriteria,
      location: portfolio.city,
      city: portfolio.city,
      state: portfolio.state,
      insurance: portfolio.coverageType,
      plan: portfolio.plan,
      category: inferCategory(portfolio.clinicalNeeds.join(" ")) ?? "All categories",
    };
    const searchQuery = portfolio.clinicalNeeds.join(" ");
    setCriteria(nextCriteria);
    setViewMode("structured");
    setConversation([]);
    setPortfolioContextActive(true);
    setView("discover");
    void runSearch(searchQuery, nextCriteria, false);
  }

  function updatePortfolio(id: string, nextPortfolio: PatientPortfolio) {
    commitPortfolios(portfolios.map((portfolio) => portfolio.id === id ? nextPortfolio : portfolio));
  }

  function removePortfolio(id: string) {
    commitPortfolios(portfolios.filter((portfolio) => portfolio.id !== id));
  }

  function attachResourceToPortfolio(portfolioId: string, resource: Resource, status: PortfolioStatus, note: string) {
    const portfolio = portfolios.find((item) => item.id === portfolioId);
    if (!portfolio) throw new Error("Choose an existing demonstration portfolio.");
    updatePortfolio(portfolioId, attachPortfolioResource(portfolio, resource, status, note));
    setAttachTarget(null);
  }

  function resetHome() {
    setView("discover");
    setCriteria(defaultCriteria);
    setQuery("");
    setChatText("");
    setConversation([]);
    setViewMode("structured");
    setResults(seedResources);
    setProviders([]);
    setNotice("");
    setError("");
    setPortfolioContextActive(false);
    setMobileMenu(false);
  }

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      const signedIn = isRegister ? await register(authEmail, authPin) : await login(authEmail, authPin);
      setAccount(signedIn);
      const cloud = await pullCloudData();
      const local = loadAppData();
      const migrated = mergeData(cloud.data ?? emptyAppData, local);
      const { portfolios: cloudPortfolios } = await pullPortfolios();
      const migratedPortfolios = mergePortfolios(loadPortfolios(), cloudPortfolios);
      setData(migrated);
      setPortfolios(migratedPortfolios);
      await pushCloudData(migrated);
      await pushPortfolios(migratedPortfolios);
      setAuthOpen(false);
      setNotice("Your Rolodex is synced. You can use this account on another device.");
      setAuthPin("");
    } catch (reason) {
      setAuthError(reason instanceof Error ? reason.message : "Could not sign in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    try {
      await logout();
      setAccount(null);
      setNotice("Signed out. Your local Rolodex is still available on this device.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not sign out.");
    }
  }

  const nav = (
    <>
      <button className={`nav-link ${view === "discover" ? "active" : ""}`} onClick={() => { setView("discover"); setMobileMenu(false); }}><Search size={17} /> Discover resources <span className="nav-shortcut">⌘ K</span></button>
      <button className={`nav-link ${view === "rolodex" ? "active" : ""}`} onClick={() => { setView("rolodex"); setMobileMenu(false); }}><Bookmark size={17} /> My Rolodex <span className="nav-count">{data.saved.length}</span></button>
      <button className={`nav-link ${view === "portfolios" ? "active" : ""}`} onClick={() => { setView("portfolios"); setMobileMenu(false); }}><FolderPlus size={17} /> Patient portfolios <span className="nav-count">{portfolios.length}</span></button>
      <button className={`nav-link ${view === "history" ? "active" : ""}`} onClick={() => { setView("history"); setMobileMenu(false); }}><Clock3 size={17} /> Recent searches</button>
    </>
  );

  return (
    <div
      className="app-shell"
      data-theme={effectiveTheme}
      data-mode={appearance.mode}
      data-high-contrast={appearance.highContrast}
      data-reduced-motion={appearance.reducedMotion}
      data-weather={weatherState}
      data-solar={solarPhase}
      data-weather-animations={appearance.theme === "atmosphere" && appearance.weatherAnimations && !appearance.reducedMotion}
    >
      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        <button className="brand home-brand" onClick={resetHome} title="Return home and clear search"><div className="brand-mark"><Stethoscope size={21} strokeWidth={2.2} /></div><div><div className="brand-name">Case Manager<span> Copilot</span></div><div className="brand-caption">YOUR RESOURCE DESK</div></div></button>
        <button className="workspace-switch"><span className="avatar avatar-green">R</span><span className="workspace-text"><strong>My workspace</strong><small>Personal library</small></span><ChevronDown size={15} /></button>
        <div className="nav-label">WORKSPACE</div>
        <nav className="primary-nav">{nav}</nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip"><div className="tip-icon"><Sparkles size={16} /></div><strong>Good care starts with good connections.</strong><p>Save what works. Your Rolodex gets more useful with every search.</p><button onClick={() => setView("rolodex")}>Explore your Rolodex <ArrowRight size={14} /></button></div>
          <button className="profile-button" onClick={() => account ? void signOut() : setAuthOpen(true)} disabled={!account && !deploymentConfig.publicAccountsEnabled} title={!deploymentConfig.publicAccountsEnabled ? "Accounts are disabled for this public demo" : undefined}><span className="avatar avatar-lavender">{account ? account.email[0]?.toUpperCase() : "R"}</span><span className="workspace-text"><strong>{account ? account.email : "Care team member"}</strong><small>{account ? "Synced account · Sign out" : "Guest account · Local only"}</small></span><ChevronDown size={15} /></button>
        </div>
      </aside>
      {mobileMenu && <button className="mobile-backdrop" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
      <main className="main-area">
        <header className="topbar"><button className="mobile-menu-button" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Open menu"><Menu size={20} /></button><div className="breadcrumb"><button className="home-crumb" onClick={resetHome}><Home size={14} /> Home</button><span>/</span><b>{view === "discover" ? "Discover resources" : view === "rolodex" ? "My Rolodex" : view === "portfolios" ? "Patient portfolios" : "Recent searches"}</b></div><div className="topbar-actions">{appearance.theme === "atmosphere" && (!deploymentConfig.liveWeatherEnabled || appearance.weatherMode === "manual") && <span className="weather-chip"><Sun size={14} /> {weatherState} · {solarPhase.replace("-", " ")}</span>}{appearance.theme === "atmosphere" && deploymentConfig.liveWeatherEnabled && appearance.weatherMode === "automatic" && weatherSnapshot && <a className="weather-chip" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" title="Weather data by Open-Meteo.com"><Sun size={14} />{weatherStatus} · {solarPhase.replace("-", " ")}<span className="weather-credit"> · Open-Meteo</span></a>}<label className="theme-quick"><Palette size={15} /><select aria-label="Workspace theme" value={appearance.theme} onChange={(event) => updateAppearance({ ...appearance, theme: event.target.value as typeof appearance.theme })}><option value="professional">Professional</option><option value="cozy">Cozy</option><option value="future">Future</option><option value="atmosphere">Atmosphere</option></select></label><button className="settings-button" aria-label="Appearance and accessibility settings" title="Appearance and accessibility settings" onClick={() => setAppearanceOpen(true)}><Settings2 size={17} /></button><span className="privacy-badge"><ShieldCheck size={14} /> No patient data needed</span><button className="help-button" title="Search guidance"><HelpCircle size={19} /></button>{deploymentConfig.publicAccountsEnabled && !account && <button className="button button-outline button-small" onClick={() => setAuthOpen(true)}>Sign in <ArrowUpRight size={14} /></button>}</div></header>
        <div className="page-content">
          {deploymentConfigError && <div className="inline-error" role="alert"><CircleHelp size={15} />{deploymentConfigError}</div>}
          {view === "discover" && <>
            <section className="hero"><div><div className="eyebrow"><span className="eyebrow-dot" /> YOUR COMMUNITY RESOURCE DESK</div><h1>Find the right care.<br /><span>Without the runaround.</span></h1><p className="hero-subtitle">Your experience. Your resources. Less research.</p></div><div className="hero-art" aria-hidden="true"><div className="orbit orbit-one"></div><div className="orbit orbit-two"></div><div className="hero-sun"></div><div className="hero-plant"><i></i><i></i><i></i></div><div className="hero-tile tile-one"><Heart size={16} /></div><div className="hero-tile tile-two"><MapPin size={16} /></div><div className="hero-tile tile-three"><Check size={16} /></div></div></section>
            <section className="search-card">
              <div className="search-card-top"><div><div className="section-kicker">RESOURCE SEARCH</div><h2>Let’s find your next good referral.</h2><p>Start with the essentials. Fine-tune the details when you need to.</p></div><div className="search-toggle"><button className={viewMode === "structured" ? "selected" : ""} onClick={() => setViewMode("structured")}><SlidersIcon /> Filters</button><button className={viewMode === "conversational" ? "selected" : ""} onClick={() => setViewMode("conversational")}><MessageCircle size={15} /> Ask Copilot</button></div></div>
              {viewMode === "structured" ? <form onSubmit={submitStructured} className="search-form">
                <div className="search-primary"><Search className="input-icon" size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="What kind of support are you looking for?" aria-label="Describe resource need" /><button className="button button-primary search-submit" type="submit" disabled={loading}>{loading ? <LoaderCircle size={17} className="spin" /> : <Search size={16} />} Find resources</button></div>
                <div className="filters-grid">
                  <ZipLocationFields
                    zip={criteria.zip}
                    city={criteria.city}
                    state={criteria.state}
                    lookupEnabled={deploymentConfig.zipLookupEnabled}
                    onZipChange={(value) => {
                      const zip = value.replace(/\D/g, "").slice(0, 5);
                      setCriteria((current) => ({ ...current, zip, location: zip }));
                    }}
                    onCityChange={(value) => updateCriteria("city", value)}
                    onStateChange={(value) => updateCriteria("state", value.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase())}
                  />
                  <label className="field"><span>COUNTY</span><input value={criteria.county} onChange={(event) => updateCriteria("county", event.target.value)} placeholder="San Francisco County" /></label>
                  <label className="field"><span>SEARCH RADIUS</span><select value={criteria.radius} onChange={(event) => updateCriteria("radius", Number(event.target.value))}><option value={5}>5 miles</option><option value={10}>10 miles</option><option value={25}>25 miles</option><option value={50}>50 miles</option><option value={100}>100 miles</option><option value={250}>250 miles</option></select></label>
                  <label className="field"><span>INSURANCE TYPE</span><select value={criteria.insurance} onChange={(event) => updateCriteria("insurance", event.target.value as InsuranceType)}>{insuranceOptions.map((option) => <option key={option}>{option}</option>)}</select></label>
                  <label className="field field-wide"><span>PLAN / NETWORK</span><input value={criteria.plan} onChange={(event) => updateCriteria("plan", event.target.value)} placeholder="Exact plan name or network" /></label>
                  <label className="field field-wide"><span>RESOURCE CATEGORY</span><select value={criteria.category} onChange={(event) => updateCriteria("category", event.target.value as SearchCriteria["category"])}><option>All categories</option>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                </div>
                <details className="more-filters"><summary>More filters <span>Accessibility, language, and eligibility</span><ChevronDown size={15} /></summary><div className="more-filter-grid"><label className="field"><span>LANGUAGE PREFERENCE</span><input value={criteria.language} onChange={(event) => updateCriteria("language", event.target.value)} placeholder="e.g. Spanish, ASL" /></label><label className="field"><span>ELIGIBILITY / REFERRAL</span><input value={criteria.eligibility} onChange={(event) => updateCriteria("eligibility", event.target.value)} placeholder="Referral, age, income..." /></label><label className="check-filter"><input type="checkbox" checked={criteria.telehealth} onChange={(event) => updateCriteria("telehealth", event.target.checked)} /> Telehealth available</label><label className="check-filter"><input type="checkbox" checked={criteria.slidingScale} onChange={(event) => updateCriteria("slidingScale", event.target.checked)} /> Free or sliding scale</label><label className="check-filter"><input type="checkbox" checked={criteria.acceptingPatients} onChange={(event) => updateCriteria("acceptingPatients", event.target.checked)} /> Accepting new patients</label><label className="check-filter"><input type="checkbox" checked={criteria.accessibility.includes("Wheelchair accessible")} onChange={(event) => updateCriteria("accessibility", event.target.checked ? ["Wheelchair accessible"] : [])} /> Wheelchair accessible</label></div></details>
                <div className="search-foot"><span><ShieldCheck size={14} /> Search without entering patient-identifying information.</span><span>Geographic filters are transient; they are not saved to the Rolodex or search history.</span></div>
              </form> : <div className="conversational">
                <div className="chat-intro"><div className="copilot-avatar"><Sparkles size={18} /></div><div><strong>{portfolioContextActive ? "Portfolio context: local-only search." : "Tell me what you’re looking for."}</strong><p>{portfolioContextActive ? "AI is disabled for this search. Portfolio details stay out of AI requests." : "I’ll help translate your needs into a search. Please don’t include patient names or other identifying details."}</p></div></div>
                {conversation.length > 0 && <div className="chat-messages">{conversation.slice(-4).map((message, index) => <div key={`${message.role}-${index}`} className={`chat-message ${message.role}`}>{message.text}</div>)}{assistantLoading && <div className="chat-message assistant"><LoaderCircle size={15} className="spin" /> Thinking it through…</div>}</div>}
                <form className="chat-form" onSubmit={sendConversation}><textarea value={chatText} onChange={(event) => setChatText(event.target.value)} placeholder="“Looking for a Spanish-speaking dentist near 94103 who takes Medicaid…”" rows={2} /><button className="button button-primary" disabled={assistantLoading || !chatText.trim()}>{assistantLoading ? <LoaderCircle size={16} className="spin" /> : <ArrowRight size={16} />} Ask Copilot</button></form>
                <div className="chat-hint"><Sparkles size={13} />{portfolioContextActive ? "Local filters only for portfolio searches. No portfolio details are sent to AI." : "Copilot helps shape your search. Always confirm coverage and availability with providers."}</div>
              </div>}
              {notice && <div className="notice-line"><Check size={14} /> {notice}</div>}
            </section>
            <div className="results-homebar"><div><button onClick={resetHome}><ArrowLeft size={14} /> Back to Home</button><span>/</span><strong>{query ? "Search results" : "Starting resources"}</strong></div><button className="clear-search" onClick={resetHome}>Clear search <X size={13} /></button></div>
            <div className="results-heading"><div><div className="section-kicker">{query ? "MATCHING RESOURCES" : "A GOOD PLACE TO START"}</div><h2>{query ? "Resources worth a closer look" : "Trusted starting points"}</h2><p>{query ? `For “${query}”${criteria.zip || criteria.location || criteria.city ? ` near ${criteria.zip || criteria.location || [criteria.city, criteria.state].filter(Boolean).join(", ")}` : ""}. Confirm coverage, availability, and eligibility before referring.` : "A curated set of free, public directories to get your search moving."}</p></div><span className="results-count">{visibleResources.length + providers.length} RESOURCES</span></div>
            {error && <div className="inline-error"><CircleHelp size={15} />{error}</div>}
            <ResourceGrid resources={visibleResources} saved={data.saved} onToggleSave={toggleSaved} onEdit={(id) => setExpandedNote(expandedNote === id ? null : id)} expandedNote={expandedNote} onUpdateSaved={updateSaved} onAttach={(resource) => setAttachTarget(resource)} />
            {providers.length > 0 && <><div className="results-heading provider-heading"><div><div className="section-kicker">CMS NATIONAL PROVIDER IDENTIFIER REGISTRY</div><h2>Healthcare providers near your search</h2><p>Public NPI records support ZIP, city, and state lookup—not mileage radius, county, insurance network, or accepting-patient verification.</p></div><span className="results-count">{providers.length} PROVIDERS</span></div><ResourceGrid resources={providers} saved={data.saved} onToggleSave={toggleSaved} onEdit={(id) => setExpandedNote(expandedNote === id ? null : id)} expandedNote={expandedNote} onUpdateSaved={updateSaved} onAttach={(resource) => setAttachTarget(resource)} /></>}
            <footer className="disclaimer"><ShieldCheck size={17} /><div><strong>Built for thoughtful referrals, not clinical advice.</strong><p>Listings are starting points, not endorsements. Confirm current details, eligibility, benefits, and appointment availability directly with each organization. Do not enter protected health information.</p></div></footer>
          </>}
          {view === "rolodex" && <><div className="subpage-hero"><div className="section-kicker">YOUR PERSONAL LIBRARY</div><h1>My Rolodex<span>.</span></h1><p>Resources you trust, all in one place. Add your notes for next time.</p><button className="button button-primary" onClick={() => setView("discover")}><Plus size={16} /> Find a resource</button><span className="privacy-badge"><LockKeyhole size={13} /> {account ? "Synced privately to your account" : "Saved on this device"}</span></div>{data.saved.length ? <ResourceGrid resources={visibleResources} saved={data.saved} onToggleSave={toggleSaved} onEdit={(id) => setExpandedNote(expandedNote === id ? null : id)} expandedNote={expandedNote} onUpdateSaved={updateSaved} onAttach={(resource) => setAttachTarget(resource)} /> : <EmptyState icon={<Bookmark size={21} />} title="Your Rolodex is ready when you are." text="Save the organizations you trust and keep helpful notes for your next referral." action={() => setView("discover")} />}</>}
          {view === "portfolios" && <PortfolioWorkspace portfolios={portfolios} account={Boolean(account)} zipLookupEnabled={deploymentConfig.zipLookupEnabled} onCreate={createPortfolio} onDelete={removePortfolio} onUseForSearch={searchWithPortfolio} onUpdate={updatePortfolio} />}
          {view === "history" && <><div className="subpage-hero"><div className="section-kicker">PICK UP WHERE YOU LEFT OFF</div><h1>Recent searches<span>.</span></h1><p>Your last searches are saved locally on this device.</p></div>{data.recentSearches.length ? <div className="history-list">{data.recentSearches.map((item) => <button key={item} className="history-row" onClick={() => { setQuery(item); void runSearch(item, { ...criteria, category: "All categories", insurance: inferInsurance(item) ?? criteria.insurance }); }}><span className="history-icon"><Clock3 size={17} /></span><span>{item}</span><ArrowUpRight size={16} /></button>)}</div> : <EmptyState icon={<Clock3 size={21} />} title="Your searches will show up here." text="Search for a resource and you can return to it later." action={() => setView("discover")} />}</>}
        </div>
      </main>
      {attachTarget && <AttachResourceDialog resource={attachTarget} portfolios={portfolios} onClose={() => setAttachTarget(null)} onSubmit={attachResourceToPortfolio} onGoToPortfolios={() => { setAttachTarget(null); setView("portfolios"); }} />}
      {appearanceOpen && <AppearanceSettingsDialog
        settings={appearance}
        weatherLocation={weatherLocation}
        locationSettings={weatherLocationSettings}
        weatherStatus={weatherStatus}
        solarStatus={solarStatus}
        weatherUpdatedAt={weatherSnapshot?.fetchedAt ?? null}
        weatherError={weatherError}
        liveWeatherEnabled={deploymentConfig.liveWeatherEnabled}
        zipLookupEnabled={deploymentConfig.zipLookupEnabled}
        onChange={updateAppearance}
        onLocationModeChange={selectWeatherLocationMode}
        onSaveManualLocation={updateManualWeatherLocation}
        onSaveAutomaticLocation={updateAutomaticWeatherLocation}
        onPermissionStatus={updateLocationPermission}
        onClearLocation={clearWeatherLocation}
        onClose={() => setAppearanceOpen(false)}
      />}
      {deploymentConfig.publicAccountsEnabled && authOpen && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false); }}><div className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title"><button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close"><X size={19} /></button><div className="auth-mark"><LockKeyhole size={21} /></div><div className="section-kicker">YOUR RESOURCE LIBRARY</div><h2 id="auth-title">{isRegister ? "Save your Rolodex across devices." : "Welcome back."}</h2><p>{isRegister ? "Create an account with your email and a private PIN. Your saved resources and notes stay yours." : "Sign in to sync your trusted resources and notes."}</p><form onSubmit={submitAuth} className="auth-form"><label className="field"><span>EMAIL ADDRESS</span><input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="you@organization.org" /></label><label className="field"><span>6-DIGIT PIN</span><input type="password" inputMode="numeric" autoComplete={isRegister ? "new-password" : "current-password"} required minLength={6} maxLength={6} pattern="[0-9]{6}" value={authPin} onChange={(event) => setAuthPin(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" /><small>Choose a PIN you can remember. Your guest Rolodex will be copied when you sign in.</small></label>{authError && <div className="auth-error">{authError}</div>}<button className="button button-primary auth-submit" disabled={authBusy}>{authBusy ? <LoaderCircle size={16} className="spin" /> : <LockKeyhole size={15} />}{isRegister ? "Create account & sync" : "Sign in & sync"}</button></form><div className="auth-switch">{isRegister ? "Already have an account?" : "New to Carelink?"} <button onClick={() => { setIsRegister(!isRegister); setAuthError(""); }}> {isRegister ? "Sign in" : "Create a free account"}</button></div><div className="auth-privacy"><ShieldCheck size={14} /> Your PIN is securely hashed. Never use your work or bank PIN.</div></div></div>}
    </div>
  );
}

function SlidersIcon() { return <span className="slider-glyph">☷</span>; }

function ResourceGrid({ resources, saved, onToggleSave, onEdit, expandedNote, onUpdateSaved, onAttach }: {
  resources: Resource[]; saved: SavedResource[]; onToggleSave: (resource: Resource) => void; onEdit: (id: string) => void;
  expandedNote: string | null; onUpdateSaved: (id: string, patch: Partial<SavedResource>) => void; onAttach: (resource: Resource) => void;
}) {
  if (!resources.length) return <div className="empty-results"><Search size={23} /><strong>No exact matches in the directory.</strong><span>Try a nearby ZIP code, broader category, or national resource listing.</span></div>;
  return <div className="resource-grid">{resources.map((resource, index) => {
    const savedItem = saved.find((item) => item.resourceId === resource.id);
    return <article className="resource-card" key={resource.id}>
      <div className="resource-card-top"><span className={`category-icon category-${index % 5}`}>{resource.category === "Transportation" ? <Truck size={18} /> : resource.category === "Food assistance" ? <Utensils size={18} /> : resource.category === "Behavioral health" ? <Heart size={18} /> : resource.category === "Dental" ? <BadgeCheck size={18} /> : <Stethoscope size={18} />}</span><div className="resource-actions"><button className="attach-button" aria-label="Attach to a demonstration portfolio" title="Attach to a demonstration portfolio" onClick={() => onAttach(resource)}><FolderPlus size={16} /></button><button className={`save-button ${savedItem ? "is-saved" : ""}`} aria-label={savedItem ? "Remove from Rolodex" : "Save to Rolodex"} title={savedItem ? "Saved to your Rolodex" : "Save to Rolodex"} onClick={() => onToggleSave(resource)}>{savedItem ? <Bookmark size={17} fill="currentColor" /> : <Bookmark size={17} />}</button></div></div>
      <div className="resource-category">{resource.category}</div><h3>{resource.name}</h3><p className="resource-description">{resource.description}</p>
      {(resource.city || resource.address || resource.locationHint) && <div className="resource-location"><MapPin size={14} />{resource.address ?? ([resource.city, resource.state].filter(Boolean).join(", ") || resource.locationHint)}</div>}
      <div className="resource-tags">{resource.coverage.slice(0, 3).map((tag) => <span key={tag} className={tag === "Sliding scale" ? "tag-green" : ""}>{tag}</span>)}{resource.npi && <span className="tag-blue">NPI {resource.npi}</span>}</div>
      {savedItem && <div className="trust-row"><button className={`trust-button ${savedItem.trusted ? "trusted" : ""}`} onClick={() => onUpdateSaved(resource.id, { trusted: !savedItem.trusted })}><Heart size={14} fill={savedItem.trusted ? "currentColor" : "none"} />{savedItem.trusted ? "A trusted resource" : "Mark as trusted"}</button><button className="note-button" onClick={() => onEdit(resource.id)}>{savedItem.notes ? "Edit note" : "Add a note"} <ArrowDownRight size={13} /></button></div>}
      {expandedNote === resource.id && savedItem && <div className="note-editor"><label htmlFor={`note-${resource.id}`}>Private note</label><textarea id={`note-${resource.id}`} value={savedItem.notes} onChange={(event) => onUpdateSaved(resource.id, { notes: event.target.value })} placeholder="What worked well? Who did you speak with?" rows={2} /><div className="rating-row"><span>Your experience</span>{[1, 2, 3, 4, 5].map((rating) => <button key={rating} title={`${rating} stars`} onClick={() => onUpdateSaved(resource.id, { rating })} className={savedItem.rating >= rating ? "rated" : ""}><Star size={15} fill={savedItem.rating >= rating ? "currentColor" : "none"} /></button>)}</div></div>}
      <div className="resource-footer"><div><span className="source-label">SOURCE</span><span className="source-name">{resource.source}</span></div>{resource.website && <a className="resource-link" href={resource.website} target="_blank" rel="noopener noreferrer">Visit site <ExternalLink size={13} /></a>}</div>
      <div className="verified-hint"><ShieldCheck size={12} />{resource.verifiedAt}</div>
    </article>;
  })}</div>;
}

function PortfolioWorkspace({ portfolios, account, zipLookupEnabled, onCreate, onDelete, onUseForSearch, onUpdate }: {
  portfolios: PatientPortfolio[];
  account: boolean;
  zipLookupEnabled: boolean;
  onCreate: (draft: PatientPortfolioDraft) => void;
  onDelete: (id: string) => void;
  onUseForSearch: (portfolio: PatientPortfolio) => void;
  onUpdate: (id: string, portfolio: PatientPortfolio) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [zip, setZip] = useState("");
  const [coverageType, setCoverageType] = useState<PatientPortfolioDraft["coverageType"]>("Medicaid");
  const [plan, setPlan] = useState("");
  const [needs, setNeeds] = useState("");
  const [demoConfirmed, setDemoConfirmed] = useState(false);
  const [formError, setFormError] = useState("");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [portfolioError, setPortfolioError] = useState("");

  function submitPortfolio(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    try {
      onCreate({
        city: city.trim(),
        state: state.trim().toUpperCase(),
        coverageType,
        plan: plan.trim(),
        clinicalNeeds: needs.split(",").map((item) => item.trim()).filter(Boolean),
      });
      setCity("");
      setState("");
      setZip("");
      setPlan("");
      setNeeds("");
      setDemoConfirmed(false);
      setCreating(false);
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "Could not create the demo portfolio.");
    }
  }

  function saveOutcome(portfolio: PatientPortfolio, linkId: string, status: PortfolioStatus, outcomeNotes: string) {
    try {
      const updated = updatePortfolioResource(portfolio, linkId, { status, outcomeNotes });
      onUpdate(portfolio.id, updated);
      setPortfolioError("");
    } catch (reason) {
      setPortfolioError(reason instanceof Error ? reason.message : "Could not update the outcome.");
    }
  }

  return <section className="portfolio-page">
    <div className="subpage-hero portfolio-hero">
      <div className="section-kicker">FICTIONAL DEMONSTRATION DATA ONLY</div>
      <h1>Patient portfolios<span>.</span></h1>
      <p>Keep prior referrals, outcomes, and follow-up needs together. This demo area is separate from your personal Rolodex.</p>
      <div className="portfolio-hero-actions"><button className="button button-primary" onClick={() => setCreating(!creating)}><Plus size={16} /> Create demo portfolio</button><span className="privacy-badge"><LockKeyhole size={13} /> {account ? "Demo data syncs to your account" : "Demo data stays on this device"}</span></div>
    </div>
    <div className="demo-warning"><ShieldAlert size={19} /><div><strong>Use fictional examples only.</strong><p>Do not enter real patient information. This feature has not been assessed or approved for real cases. Automated checks are best-effort, not a guarantee that identifying information will be detected. Follow your organization’s privacy policies.</p></div></div>
    {creating && <form className="portfolio-form" onSubmit={submitPortfolio}>
      <div className="portfolio-form-heading"><div><div className="section-kicker">NEW FICTIONAL CASE</div><h2>Create a demo portfolio</h2></div><button type="button" className="modal-close inline-close" onClick={() => { setCreating(false); setFormError(""); }} aria-label="Close form"><X size={17} /></button></div>
      <div className="reference-code-preview"><LockKeyhole size={15} /><span>A random demo reference code will be generated. No initials or name are collected.</span></div>
      <div className="portfolio-fields">
        <ZipLocationFields zip={zip} city={city} state={state} zipLabel="DEMO ZIP (NOT SAVED)" cityLabel="FICTIONAL DEMO CITY" lookupEnabled={zipLookupEnabled} onZipChange={(value) => setZip(value.replace(/\D/g, "").slice(0, 5))} onCityChange={setCity} onStateChange={(value) => setState(value.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase())} />
        <small className="zip-lookup-note">{zipLookupEnabled ? "The ZIP code is used only to fill city and state; it is not saved with this demo portfolio." : "Automatic ZIP lookup is disabled; enter city and state manually. The ZIP is not saved with this demo portfolio."}</small>
        <label className="field"><span>COVERAGE TYPE</span><select value={coverageType} onChange={(event) => setCoverageType(event.target.value as PatientPortfolioDraft["coverageType"])}>{portfolioCoverages.map((option) => <option key={option}>{option}</option>)}</select></label>
        <label className="field"><span>PLAN NAME <small>(no member or policy ID)</small></span><input value={plan} onChange={(event) => setPlan(event.target.value)} maxLength={120} placeholder="Optional plan name" /></label>
        <label className="field portfolio-needs-field"><span>GENERAL NEEDS / FOLLOW-UP TAGS</span><input value={needs} onChange={(event) => setNeeds(event.target.value)} maxLength={500} placeholder="e.g. dental care, transportation, follow-up" /><small>Separate general tags with commas. No diagnoses tied to a real person.</small></label>
      </div>
      <label className="demo-confirm"><input type="checkbox" checked={demoConfirmed} onChange={(event) => setDemoConfirmed(event.target.checked)} required /> I confirm this portfolio contains fictional demonstration data only.</label>
      {formError && <div className="auth-error">{formError}</div>}
      <div className="portfolio-form-actions"><button type="button" className="button button-outline" onClick={() => setCreating(false)}>Cancel</button><button className="button button-primary" disabled={!demoConfirmed}>Create demo portfolio</button></div>
    </form>}
    {portfolioError && <div className="inline-error"><CircleHelp size={15} />{portfolioError}</div>}
    {portfolios.length === 0 && !creating
      ? <EmptyState icon={<FolderPlus size={21} />} title="No demo portfolios yet." text="Create a fictional example to see follow-up tracking and referral outcomes. No real patient records are allowed here." action={() => setCreating(true)} />
      : <div className="portfolio-grid">{portfolios.map((portfolio) => <article className="portfolio-card" key={portfolio.id}>
        <div className="portfolio-card-head"><div className="reference-avatar"><FolderPlus size={17} /></div><div className="portfolio-title"><span>DEMO REFERENCE</span><h2>{portfolio.referenceCode}</h2></div><button className="delete-portfolio" title="Delete demonstration portfolio" aria-label="Delete demonstration portfolio" onClick={() => onDelete(portfolio.id)}><Trash2 size={16} /></button></div>
        <div className="portfolio-facts"><span><MapPin size={14} />{[portfolio.city, portfolio.state].filter(Boolean).join(", ") || "Location not specified"}</span><span>{portfolio.coverageType}{portfolio.plan ? ` · ${portfolio.plan}` : ""}</span></div>
        <div className="portfolio-needs"><span>FOLLOW-UP NEEDS</span><div>{portfolio.clinicalNeeds.length ? portfolio.clinicalNeeds.map((need) => <span className="need-tag" key={need}>{need}</span>) : <small>No needs added.</small>}</div></div>
        <button className="button button-outline portfolio-search-button" onClick={() => onUseForSearch(portfolio)}><Search size={14} /> Use this portfolio to set search filters</button>
        <div className="portfolio-resource-heading"><strong>Previously used resources</strong><span>{portfolio.resources.length}</span></div>
        {portfolio.resources.length === 0 ? <p className="no-linked-resources">Attach a search result to record its referral status and outcome.</p> : <div className="portfolio-resource-list">{portfolio.resources.map((link) => <div className="portfolio-resource" key={link.id}>
          <div className="portfolio-resource-title"><span className="resource-category">{link.resource.category}</span><strong>{link.resource.name}</strong></div>
          <label className="field status-field"><span>REFERRAL STATUS</span><select value={link.status} onChange={(event) => saveOutcome(portfolio, link.id, event.target.value as PortfolioStatus, noteDrafts[link.id] ?? link.outcomeNotes)}>{portfolioStatuses.map((status) => <option key={status}>{status}</option>)}</select></label>
          <label className="field outcome-field"><span>OUTCOME / FOLLOW-UP NOTE (NON-IDENTIFYING)</span><textarea rows={2} maxLength={500} value={noteDrafts[link.id] ?? link.outcomeNotes} onChange={(event) => setNoteDrafts((drafts) => ({ ...drafts, [link.id]: event.target.value }))} onBlur={() => saveOutcome(portfolio, link.id, link.status, noteDrafts[link.id] ?? link.outcomeNotes)} placeholder="e.g. Call back next week to confirm appointment" /></label>
          <button className="unlink-resource" onClick={() => onUpdate(portfolio.id, detachPortfolioResource(portfolio, link.id))}><X size={13} /> Remove from portfolio</button>
        </div>)}</div>}
      </article>)}</div>}
  </section>;
}

function AttachResourceDialog({ resource, portfolios, onClose, onSubmit, onGoToPortfolios }: {
  resource: Resource;
  portfolios: PatientPortfolio[];
  onClose: () => void;
  onSubmit: (portfolioId: string, resource: Resource, status: PortfolioStatus, note: string) => void;
  onGoToPortfolios: () => void;
}) {
  const [portfolioId, setPortfolioId] = useState(portfolios[0]?.id ?? "");
  const [status, setStatus] = useState<PortfolioStatus>("Referred");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const issues = validateOutcomeNote(note);
    if (issues.length) { setError(issues.join(" ")); return; }
    if (!portfolioId) { setError("Create a fictional demo portfolio first."); return; }
    try {
      onSubmit(portfolioId, resource, status, note);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not attach the resource.");
    }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="auth-modal attach-modal" role="dialog" aria-modal="true" aria-labelledby="attach-title"><button className="modal-close" onClick={onClose} aria-label="Close"><X size={19} /></button><div className="auth-mark"><FolderPlus size={21} /></div><div className="section-kicker">FICTIONAL DEMONSTRATION DATA ONLY</div><h2 id="attach-title">Add resource to a portfolio</h2><p className="attach-resource-name">{resource.name}</p>{portfolios.length === 0 ? <><div className="demo-warning compact-warning"><ShieldAlert size={17} /><div><strong>No demo portfolios exist yet.</strong><p>Create a fictional demo portfolio before attaching resources. Do not enter real patient information.</p></div></div><button className="button button-primary auth-submit" onClick={onGoToPortfolios}>Create demo portfolio</button></> : <form className="auth-form" onSubmit={submit}>
      <label className="field"><span>DEMO PORTFOLIO</span><select value={portfolioId} onChange={(event) => setPortfolioId(event.target.value)}>{portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.referenceCode} · {portfolio.city || "No city"}</option>)}</select></label>
      <label className="field"><span>REFERRAL STATUS</span><select value={status} onChange={(event) => setStatus(event.target.value as PortfolioStatus)}>{portfolioStatuses.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label className="field"><span>OUTCOME NOTE <small>(non-identifying only)</small></span><textarea rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Left a message; follow up next week" /></label>
      {error && <div className="auth-error">{error}</div>}<button className="button button-primary auth-submit">Attach resource</button>
    </form>}</div></div>;
}

function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action: () => void }) {
  return <div className="empty-state"><div className="empty-state-icon">{icon}</div><h2>{title}</h2><p>{text}</p><button className="button button-outline" onClick={action}><Search size={15} /> Discover resources</button></div>;
}

export default App;
