# Case Manager Copilot

**Your experience. Your resources. Less research.**

Case Manager Copilot is a local-first resource research assistant for outpatient case managers, nurses, social workers, and patient navigators. It combines structured filters and deterministic conversational search with a built-in community-resource directory, a trusted-referral Rolodex, fictional patient-portfolio demonstrations, and optional integrations.

> Resource listings are starting points, not endorsements or guarantees of network participation, eligibility, or availability. Confirm details directly with each organization. Do not enter patient-identifying information.

## What’s included

- React, TypeScript, and Vite frontend with responsive structured and conversational search.
- The ten core categories: primary care, specialists, medication assistance, transportation, dental, behavioral health, home health & DME, housing / shelter, food assistance, and legal aid.
- Built-in national community-resource directory, usable without D1.
- Optional CMS National Plan and Provider Enumeration System (NPPES) NPI Registry provider lookup. It is disabled in Public Demo Mode pending confirmation of applicable terms.
- Deterministic conversational filter parsing; optional Cloudflare Workers AI assistance is disabled by default.
- Guest Rolodex, notes, trust markers, ratings, preferences, and recent searches stored in browser `localStorage`.
- Four appearance themes, light/dark and accessibility controls, plus an opt-in weather-responsive Atmosphere preview.
- Patient portfolio demonstrations use random `DEMO-` reference codes and fictional details only. These records are separate from the personal Rolodex; cloud sync is disabled in Public Demo Mode.
- Optional email and six-digit PIN accounts, with a salted PBKDF2 PIN hash, rate-limited sign-in attempts, HttpOnly session cookie, and D1-backed sync. All account and sync endpoints are rejected server-side in Public Demo Mode.
- Cloudflare Worker API, D1 migrations, and SPA asset routing configuration.

## Requirements

- Node.js 20.19+ or 22.12+ and npm.
- A Cloudflare account and Wrangler CLI for Worker/D1 deployment. `wrangler` is included in the development dependencies.

## Local development

Public Demo Mode uses the bundled directory and does not require D1 migrations:

```sh
npm install
npm run worker:dev
```

In another terminal, run:

```sh
npm run dev
```

Vite serves the frontend on `http://localhost:5173` and proxies `/api` requests to the local Worker on port `8787`. The default Worker has no D1 binding and serves bundled resources.

The optional D1/account configuration is separate:

```sh
npm run db:migrate:local
npm run worker:dev:accounts
```

`wrangler.accounts.toml` has a placeholder D1 ID and keeps all integrations disabled until explicitly configured. For local account-flow testing only, set `ENABLE_PUBLIC_ACCOUNTS = "true"` in that file after applying local migrations.

Patient portfolios are fictional demonstrations only; do not enter real case details. The demo has best-effort input warnings and has not been assessed for real patient records. Portfolio-derived searches use structured filters and do not call Workers AI. Search geography is transient and kept separate from saved Rolodex preferences.

## Appearance and weather

The header theme selector offers Professional, Cozy, Future, and Atmosphere. Appearance settings include light/dark/system display, high contrast, reduced motion, optional atmospheric animation, and Atmosphere's independent live/manual solar and weather previews. Solar phases use Open-Meteo sunrise/sunset data: dawn (30 minutes before through 45 minutes after sunrise), daytime, golden hour (45 minutes before sunset), twilight (through 30 minutes after sunset), and nighttime. A local timer updates phases without another request. Every weather condition can be mixed with each solar phase.

Weather is optional and disabled by default in Public Demo Mode. When explicitly enabled, its location settings offer manual city/state or ZIP and opt-in browser geolocation. The app checks browser permission state before silently refreshing an already-granted location; it never prompts automatically, and a denied permission is not retried. Locations, coordinates, weather/solar cache, and update times stay in dedicated browser storage and are not synced to accounts or used for patient searches. Cached responses are reused for 30 minutes and for movement within roughly 8 km; preview and accessibility changes do not by themselves require new weather data.

The prototype can use Open-Meteo's public Forecast API without an API key. Its current [Terms of Use](https://open-meteo.com/en/terms) restrict the free API to non-commercial use and list usage limits; API data use [CC BY 4.0](https://open-meteo.com/en/licence) and require attribution. Whether a professional portfolio demonstration qualifies for non-commercial use is unresolved, so `ENABLE_LIVE_WEATHER` defaults to `false`. Verify applicability and current terms before enabling. No paid weather service is configured or purchased.

## ZIP code autofill

Search, fictional portfolio, and manual Atmosphere location forms share a five-digit US ZIP lookup. When enabled, it preserves leading zeroes, fills the preferred city/state, supports returned alternatives, caches successful lookups, and allows manual entry. It calls `https://api.zippopotam.us/us/{zip}` and sends only the ZIP code. `ENABLE_ZIP_LOOKUP` defaults to `false` because provider permissions, source-data licensing, reliability, coverage, and redistribution terms have not been independently verified. No ZIP dataset is bundled. Manual city/state entry remains available.

The development spot checks for `48017` and `02138` are not evidence of nationwide accuracy or coverage. Do not bundle or redistribute a postal dataset without verifying its license.

## Tests and build

```sh
npm test
npm run db:migrate:local
npm run build
```

## Cloudflare deployment

### Public Demo Mode (default; no D1 binding)

Authenticate with Cloudflare:

```sh
npx wrangler login
```

Test/build, then deploy the static assets and Worker:

```sh
npm test
npm run build
npm run deploy
```

`wrangler.toml` is the public configuration. It intentionally has no D1 or AI binding. Built-in resources and deterministic parsing work without those services. The default variables `ENABLE_PUBLIC_ACCOUNTS`, `ENABLE_LIVE_WEATHER`, `ENABLE_NPPES_LOOKUPS`, `ENABLE_ZIP_LOOKUP`, and `ENABLE_WORKERS_AI` are all `"false"`.

### Optional account-enabled deployment (do not use until reviewed)

The `wrangler.accounts.toml` template preserves the D1, account, sync, and Workers AI code paths. It uses a separate Worker name, has a placeholder D1 ID, and still defaults every feature switch to false. Only after privacy, security, licensing, account lifecycle, and Cloudflare quota reviews:

1. Create a D1 database and put its ID in `wrangler.accounts.toml`.
2. Apply migrations with `npm run db:migrate:remote`.
3. Explicitly enable only the reviewed feature switches in that config.
4. Build and deploy with `npm run deploy:accounts`.

No remote D1 database, paid feature, public account, or live external integration has been enabled by this project. Check current Cloudflare quotas and account workload before activation.

## Data, privacy, and limitations

- Public Demo Mode keeps guest data in browser storage. Account, Rolodex sync, and portfolio sync endpoints are rejected server-side unless `ENABLE_PUBLIC_ACCOUNTS` is exactly `"true"`; if enabled without D1, they return 503.
- Fictional demonstration portfolios use a separate local-storage key and, only in a separately configured account deployment, the D1 `patient_portfolios` table. They are never sent to Workers AI; portfolio-derived searches stay in structured/local filter parsing. These safeguards are not a substitute for privacy review or authorization for real-case use.
- If live weather is explicitly enabled, its location remains a local preference separate from case-search geography. Only that selected location is sent to Open-Meteo.
- Atmosphere location/weather requests, ZIP lookups, NPPES provider lookups, and Workers AI are each disabled by default. Manual resource search uses the built-in directory. Verify provider terms, licensing, non-commercial eligibility, attribution, rate limits, and data handling before enabling any external integration.
- Cloud sync contains saved resource metadata, user-written notes, ratings, preferences, and recent search phrases. Avoid adding patient identifiers or protected health information.
- Account PINs are salted and hashed with PBKDF2-SHA-256 (120,000 iterations); session tokens are stored hashed and sent using an HttpOnly, SameSite=Lax cookie. Use HTTPS in production.
- The six-digit PIN is a lightweight credential, not an organizational identity provider. Do not reuse a banking, device, or work credential.
- Search results are informational. The seed directory is intentionally composed of reputable national organizations and public directories, not a local provider guarantee.
- NPPES is a public enumeration registry, not a credentialing, licensing, availability, insurance-network, or quality directory. Its API does not expose geographic distance. Public requests remain disabled until applicable terms and operational requirements are confirmed.
- D1 seed values are directory pointers and general descriptions, not patient-specific eligibility advice.
- Remaining pre-activation checks: confirm Zippopotam.us service and underlying-data permissions; determine whether this demonstration meets Open-Meteo's non-commercial terms; verify current NPPES API terms and limits; measure PBKDF2 login cost against the Workers CPU budget; and review account deletion, recovery, and privacy lifecycle requirements.
- The account login lockout is D1-backed and keyed by email, not a global IP/edge abuse limit. It does not provide a complete defense against distributed abuse; do not enable public accounts before adding and reviewing appropriate shared rate limiting and operational monitoring.
- The public configuration intentionally has no D1 or Workers AI binding. Do not treat the optional account configuration or fictional portfolio input checks as authorization to process real patient information.
