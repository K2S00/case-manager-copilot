import { categories, defaultCriteria, emptyAppData, type AppData, type Category, type InsuranceType, type Resource, type SearchCriteria } from "../src/types";
import { seedResources } from "../src/data/resources";
import { isPatientPortfolio } from "../src/lib/portfolio";

interface D1PreparedStatement {
  bind(...values: (string | number | null)[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}
interface AiBinding { run(model: string, input: Record<string, unknown>): Promise<unknown>; }
interface AssetBinding { fetch(request: Request): Promise<Response>; }
interface Env {
  DB?: D1Database;
  AI?: AiBinding;
  ASSETS: AssetBinding;
  ENABLE_PUBLIC_ACCOUNTS?: string;
  ENABLE_LIVE_WEATHER?: string;
  ENABLE_NPPES_LOOKUPS?: string;
  ENABLE_ZIP_LOOKUP?: string;
  ENABLE_WORKERS_AI?: string;
}

const SESSION_COOKIE = "cmc_session";
const SESSION_DAYS = 30;
const PIN_ITERATIONS = 120_000;

function requireDatabase(env: Env): D1Database {
  if (!env.DB) throw new Error("Cloud persistence is not configured for this deployment.");
  return env.DB;
}
function isAccountEndpoint(pathname: string): boolean {
  return pathname === "/api/auth" || pathname.startsWith("/api/auth/")
    || pathname === "/api/sync" || pathname === "/api/portfolios";
}
function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
}
function badRequest(message: string, status = 400): Response { return json({ error: message }, status); }
async function bodyJson(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
}
function cleanEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().slice(0, 254) : "";
}
function randomHex(bytes: number): string {
  const value = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function digest(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function pinHash(pin: string, saltHex: string): Promise<string> {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PIN_ITERATIONS }, key, 256);
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function cookie(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
function clearCookie(request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}
function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  const prefix = `${name}=`;
  const pair = header.split(";").map((item) => item.trim()).find((item) => item.startsWith(prefix));
  return pair ? decodeURIComponent(pair.slice(prefix.length)) : null;
}
async function authenticatedUser(request: Request, env: Env): Promise<{ id: string; email: string } | null> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token || token.length > 200) return null;
  const tokenHash = await digest(token);
  const session = await requireDatabase(env).prepare("SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > datetime('now')")
    .bind(tokenHash).first<{ id: string; email: string }>();
  return session;
}
async function createSession(userId: string, request: Request, env: Env): Promise<Response> {
  const token = randomHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString().slice(0, 19).replace("T", " ");
  await requireDatabase(env).prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await digest(token), userId, expires).run();
  return json({ ok: true }, 200, { "Set-Cookie": cookie(token, request) });
}

async function authRegister(request: Request, env: Env): Promise<Response> {
  const db = requireDatabase(env);
  const body = await bodyJson(request);
  const email = cleanEmail(body.email);
  const pin = typeof body.pin === "string" ? body.pin : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return badRequest("Enter a valid email address.");
  if (!/^\d{6}$/.test(pin)) return badRequest("Choose a six-digit PIN.");
  const exists = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
  if (exists) return badRequest("An account already exists for this email. Try signing in.", 409);
  const id = randomHex(16);
  const salt = randomHex(16);
  await db.prepare("INSERT INTO users (id, email, pin_salt, pin_hash) VALUES (?, ?, ?, ?)")
    .bind(id, email, salt, await pinHash(pin, salt)).run();
  const response = await createSession(id, request, env);
  return json({ id, email }, 201, { "Set-Cookie": response.headers.get("Set-Cookie") ?? "" });
}

async function authLogin(request: Request, env: Env): Promise<Response> {
  const db = requireDatabase(env);
  const body = await bodyJson(request);
  const email = cleanEmail(body.email);
  const pin = typeof body.pin === "string" ? body.pin : "";
  if (!email || !/^\d{6}$/.test(pin)) return badRequest("Enter your email and six-digit PIN.");
  const now = Math.floor(Date.now() / 1000);
  const attempt = await db.prepare("SELECT attempts, locked_until FROM auth_attempts WHERE email = ?").bind(email).first<{ attempts: number; locked_until: number }>();
  if (attempt && attempt.locked_until > now) return badRequest("Too many sign-in attempts. Try again in 15 minutes.", 429);
  const user = await db.prepare("SELECT id, email, pin_salt, pin_hash FROM users WHERE email = ?").bind(email)
    .first<{ id: string; email: string; pin_salt: string; pin_hash: string }>();
  const supplied = user ? await pinHash(pin, user.pin_salt) : await pinHash(pin, "00000000000000000000000000000000");
  if (!user || supplied !== user.pin_hash) {
    const attempts = (attempt?.attempts ?? 0) + 1;
    await db.prepare("INSERT INTO auth_attempts (email, attempts, locked_until) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET attempts = excluded.attempts, locked_until = excluded.locked_until")
      .bind(email, attempts >= 8 ? 0 : attempts, attempts >= 8 ? now + 900 : 0).run();
    return badRequest("Email or PIN is incorrect.", 401);
  }
  await db.prepare("DELETE FROM auth_attempts WHERE email = ?").bind(email).run();
  const session = await createSession(user.id, request, env);
  return json({ id: user.id, email: user.email }, 200, { "Set-Cookie": session.headers.get("Set-Cookie") ?? "" });
}

async function authLogout(request: Request, env: Env): Promise<Response> {
  const db = requireDatabase(env);
  const token = cookieValue(request, SESSION_COOKIE);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await digest(token)).run();
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie(request) });
}

async function syncData(request: Request, env: Env): Promise<Response> {
  const db = requireDatabase(env);
  const user = await authenticatedUser(request, env);
  if (!user) return badRequest("Sign in to sync your resource library.", 401);
  if (request.method === "GET") {
    const row = await db.prepare("SELECT payload, updated_at FROM user_data WHERE user_id = ?").bind(user.id)
      .first<{ payload: string; updated_at: string }>();
    const data = row ? JSON.parse(row.payload) as AppData : emptyAppData;
    return json({ data, updatedAt: row?.updated_at ?? null });
  }
  const body = await bodyJson(request);
  const data = body.data;
  if (!data || typeof data !== "object" || !Array.isArray((data as AppData).saved) || !Array.isArray((data as AppData).recentSearches)) return badRequest("Invalid resource library payload.");
  const payload = JSON.stringify(data);
  if (payload.length > 262_144) return badRequest("Your resource library is too large to sync.", 413);
  await db.prepare("INSERT INTO user_data (user_id, payload) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, updated_at = datetime('now')")
    .bind(user.id, payload).run();
  return json({ ok: true });
}

async function syncPortfolios(request: Request, env: Env): Promise<Response> {
  const db = requireDatabase(env);
  const user = await authenticatedUser(request, env);
  if (!user) return badRequest("Sign in to sync demonstration portfolios.", 401);
  if (request.method === "GET") {
    const result = await db.prepare("SELECT id, reference_code, city, state, coverage_type, plan, clinical_needs, resource_links, created_at, updated_at FROM patient_portfolios WHERE user_id = ? ORDER BY updated_at DESC")
      .bind(user.id).all<Record<string, string>>();
    const portfolios = result.results.map((row) => ({
      id: row.id,
      referenceCode: row.reference_code,
      city: row.city,
      state: row.state,
      coverageType: row.coverage_type,
      plan: row.plan,
      clinicalNeeds: JSON.parse(row.clinical_needs) as string[],
      resources: JSON.parse(row.resource_links) as unknown[],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
    return json({ portfolios });
  }
  const body = await bodyJson(request);
  if (!Array.isArray(body.portfolios) || body.portfolios.length > 50) return badRequest("Submit up to 50 fictional demonstration portfolios.", 413);
  const portfolios: unknown[] = body.portfolios;
  if (!portfolios.every(isPatientPortfolio)) return badRequest("Portfolio data failed demo-only validation. Check the reference code and remove identifying information.");
  const totalLinks = portfolios.reduce((total, item) => total + item.resources.length, 0);
  const serialized = JSON.stringify(portfolios);
  if (serialized.length > 524_288 || totalLinks > 500) return badRequest("The demonstration portfolio collection is too large to sync.", 413);
  const statements = [
    db.prepare("DELETE FROM patient_portfolios WHERE user_id = ?").bind(user.id),
    ...portfolios.map((portfolio) => db.prepare(
      "INSERT INTO patient_portfolios (id, user_id, reference_code, city, state, coverage_type, plan, clinical_needs, resource_links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      portfolio.id, user.id, portfolio.referenceCode, portfolio.city, portfolio.state, portfolio.coverageType,
      portfolio.plan, JSON.stringify(portfolio.clinicalNeeds), JSON.stringify(portfolio.resources), portfolio.createdAt, portfolio.updatedAt,
    )),
  ];
  await db.batch(statements);
  return json({ ok: true });
}

function categoryFromQuery(query: string): Category | undefined {
  const q = query.toLowerCase();
  const ordered: [RegExp, Category][] = [
    [/dental|dentist|tooth/, "Dental"], [/behavioral|mental health|therap|psychiatr/, "Behavioral health"],
    [/home health|dme|wheelchair|medical equipment/, "Home health & DME"],
    [/medication|prescription|pharmacy|drug cost/, "Medication assistance"],
    [/transport|ride|paratransit/, "Transportation"], [/shelter|housing|rent|eviction/, "Housing / shelter"],
    [/food|grocery|pantry|snap|meal/, "Food assistance"], [/legal|lawyer|attorney/, "Legal aid"],
    [/specialist|cardiolog|dermatolog|oncolog|neurolog|orthoped/, "Specialists"],
    [/primary care|doctor|physician|family medicine/, "Primary care"],
  ];
  return ordered.find(([pattern]) => pattern.test(q))?.[1];
}
function inferInsurance(query: string): InsuranceType | undefined {
  const q = query.toLowerCase();
  if (/dual[\s-]eligible/.test(q)) return "Dual eligible";
  if (/medicare advantage/.test(q)) return "Medicare Advantage";
  if (/medicare/.test(q)) return "Medicare";
  if (/medicaid/.test(q)) return "Medicaid";
  if (/uninsured|no insurance/.test(q)) return "Uninsured";
  if (/self[\s-]pay/.test(q)) return "Self-pay";
  if (/commercial|employer plan/.test(q)) return "Commercial";
  return undefined;
}
function parsedCriteria(query: string, current: SearchCriteria): SearchCriteria {
  const next = { ...current };
  const category = categoryFromQuery(query);
  const insurance = inferInsurance(query);
  if (category) next.category = category;
  if (insurance) next.insurance = insurance;
  const zip = query.match(/\b\d{5}(?:-\d{4})?\b/);
  if (zip) { next.zip = zip[0].slice(0, 5); next.location = zip[0].slice(0, 5); }
  const radius = query.match(/\b(?:within|under|radius(?: of)?)\s+(\d{1,3})\s*(?:mi|miles)?\b/i);
  if (radius) next.radius = Math.min(250, Number(radius[1]));
  if (/sliding.scale|reduced.cost|low.cost|free/i.test(query)) next.slidingScale = true;
  if (/telehealth|virtual|online visit/i.test(query)) next.telehealth = true;
  if (/wheelchair|accessible|accessibility/i.test(query)) next.accessibility = ["Wheelchair accessible"];
  const language = query.match(/\b(spanish|mandarin|chinese|arabic|vietnamese|french|asl)\b/i);
  if (language) next.language = language[1];
  if (/accepting new|new patients|taking patients/i.test(query)) next.acceptingPatients = true;
  return next;
}
function parseCriteria(input: unknown, query: string): SearchCriteria {
  const source = input && typeof input === "object" ? input as Partial<SearchCriteria> : {};
  const criteria = { ...defaultCriteria, ...source };
  if (!categories.includes(criteria.category as Category) && criteria.category !== "All categories") criteria.category = "All categories";
  if (!["Any coverage", "Medicare", "Medicare Advantage", "Medicaid", "Commercial", "Dual eligible", "Uninsured", "Self-pay"].includes(criteria.insurance as string)) criteria.insurance = "Any coverage";
  return parsedCriteria(query, criteria);
}

function providerCategory(taxonomy: string): Category {
  const value = taxonomy.toLowerCase();
  if (/dentist|dental/.test(value)) return "Dental";
  if (/psychiatr|psycholog|behavioral|mental health|counsel/.test(value)) return "Behavioral health";
  if (/home health|home infusion|durable medical|medical equipment|hospice/.test(value)) return "Home health & DME";
  if (/pharmac|pharmacy/.test(value)) return "Medication assistance";
  if (/specialist|surgery|cardio|dermat|oncolog|orthop|neurolog|pediatric/.test(value)) return "Specialists";
  return "Primary care";
}
function providerTaxonomy(category: Category | undefined): string | undefined {
  if (category === "Dental") return "Dentist";
  if (category === "Behavioral health") return "Mental Health";
  if (category === "Home health & DME") return "Home Health";
  if (category === "Medication assistance") return "Pharmacy";
  if (category === "Specialists") return "Internal Medicine";
  if (category === "Primary care") return "Family Medicine";
  return undefined;
}
function rowToResource(row: Record<string, unknown>): Resource {
  return {
    id: String(row.id), name: String(row.name), category: row.category as Category,
    description: String(row.description), website: String(row.website ?? ""), phone: String(row.phone ?? ""),
    coverage: JSON.parse(String(row.coverage ?? "[]")) as string[], tags: JSON.parse(String(row.tags ?? "[]")) as string[],
    locationHint: String(row.location_hint ?? ""), source: String(row.source ?? ""), verifiedAt: String(row.verified_at ?? ""),
    national: Boolean(row.national),
  };
}
function rankResources(resources: Resource[], criteria: SearchCriteria, query: string): Resource[] {
  const category = criteria.category === "All categories" ? categoryFromQuery(query) : criteria.category;
  const insurance = criteria.insurance === "Any coverage" ? inferInsurance(query) : criteria.insurance;
  const q = query.toLowerCase();
  return resources.map((resource) => {
    const text = `${resource.name} ${resource.category} ${resource.description} ${resource.tags.join(" ")}`.toLowerCase();
    let score = resource.national ? 1 : 2;
    if (category === resource.category) score += 12;
    if (insurance && resource.coverage.some((item) => item.toLowerCase().includes(insurance.toLowerCase()))) score += 6;
    if (criteria.slidingScale && resource.coverage.includes("Sliding scale")) score += 7;
    for (const word of q.split(/\s+/).filter((item) => item.length > 3)) if (text.includes(word)) score += 1;
    return { resource, score };
  }).filter(({ resource }) => {
    if (criteria.category !== "All categories" && resource.category !== criteria.category) return false;
    if (criteria.slidingScale && !resource.coverage.includes("Sliding scale") && !resource.tags.some((tag) => tag.includes("sliding scale"))) return false;
    if (insurance && !resource.coverage.some((item) => item.toLowerCase().includes(insurance.toLowerCase()) || item.toLowerCase() === "all coverage types")) return false;
    return true;
  }).sort((a, b) => b.score - a.score || a.resource.name.localeCompare(b.resource.name)).map(({ resource }) => resource);
}

async function searchNppes(criteria: SearchCriteria, query: string): Promise<{ providers: Resource[]; error?: string }> {
  const category = criteria.category === "All categories" ? categoryFromQuery(query) : criteria.category;
  const taxonomy = providerTaxonomy(category);
  if (category && !taxonomy) return { providers: [] };
  const params = new URLSearchParams({ version: "2.1", limit: "15", enumeration_type: "NPI-1" });
  if (criteria.zip) params.set("postal_code", criteria.zip.slice(0, 5));
  else if (criteria.location && /^\d{5}$/.test(criteria.location.trim())) params.set("postal_code", criteria.location.trim());
  if (criteria.city) params.set("city", criteria.city);
  if (criteria.state) params.set("state", criteria.state.toUpperCase().slice(0, 2));
  if (!criteria.city && !criteria.state && !criteria.zip && /^\d{5}$/.test(query.trim())) params.set("postal_code", query.trim());
  if (taxonomy) params.set("taxonomy_description", taxonomy);
  else if (query.trim()) params.set("organization_name", query.trim().slice(0, 100));
  if (!params.has("postal_code") && !params.has("city") && !params.has("state") && !params.has("organization_name")) return { providers: [] };
  try {
    const response = await fetch(`https://npiregistry.cms.hhs.gov/api/?${params}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { providers: [], error: `NPPES returned HTTP ${response.status}.` };
    const payload = await response.json() as { results?: Array<Record<string, unknown>> };
    const providers = (payload.results ?? []).map((item): Resource | null => {
      const basic = item.basic as Record<string, unknown> | undefined;
      const taxonomies = Array.isArray(item.taxonomies) ? item.taxonomies as Array<Record<string, unknown>> : [];
      const taxonomyItem = taxonomies.find((entry) => entry.primary === true) ?? taxonomies[0];
      const taxonomyDescription = String(taxonomyItem?.desc ?? "Healthcare provider");
      const addresses = Array.isArray(item.addresses) ? item.addresses as Array<Record<string, unknown>> : [];
      const practice = addresses.find((address) => address.address_purpose === "LOCATION") ?? addresses[0];
      if (!basic || !practice) return null;
      const organization = String(basic.organization_name ?? "").trim();
      const person = [basic.first_name, basic.middle_name, basic.last_name].filter(Boolean).join(" ");
      const name = organization || person;
      if (!name) return null;
      const city = String(practice.city ?? "");
      const state = String(practice.state ?? "");
      const address = [practice.address_1, practice.address_2, city, state, practice.postal_code].filter(Boolean).join(", ");
      const phone = String(practice.telephone_number ?? "").replace(/\D/g, "");
      return {
        id: `npi-${String(item.number)}`, npi: String(item.number), name,
        category: providerCategory(taxonomyDescription),
        description: `${taxonomyDescription}. NPPES registry listing; contact the practice to confirm current services and insurance.`,
        website: "", phone: phone.length === 10 ? `(${phone.slice(0, 3)}) ${phone.slice(3, 6)}-${phone.slice(6)}` : phone,
        coverage: ["Contact provider to confirm insurance"], tags: [taxonomyDescription, "NPI registry"],
        locationHint: address, address, city, state, source: "CMS NPPES NPI Registry",
        verifiedAt: "Public registry record — verify licensure, network, and availability",
      } as Resource;
    }).filter((item): item is Resource => Boolean(item));
    return { providers };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network request failed.";
    return { providers: [], error: `NPPES provider lookup unavailable (${message}).` };
  }
}

async function search(request: Request, env: Env): Promise<Response> {
  const body = await bodyJson(request);
  const query = typeof body.query === "string" ? body.query.slice(0, 500) : "";
  const criteria = parseCriteria(body.criteria, query);
  const resources = env.DB
    ? (await env.DB.prepare("SELECT * FROM resources").all<Record<string, unknown>>()).results.map(rowToResource)
    : seedResources;
  const matched = rankResources(resources, criteria, query);
  const providerResult = env.ENABLE_NPPES_LOOKUPS === "true"
    ? await searchNppes(criteria, query)
    : { providers: [] as Resource[], error: "Public NPPES lookups are disabled for this deployment; showing the built-in resource directory." };
  return json({ resources: matched, providers: providerResult.providers, providerError: providerResult.error });
}

async function assistant(request: Request, env: Env): Promise<Response> {
  const body = await bodyJson(request);
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 1000) : "";
  if (!query) return badRequest("Tell Copilot what kind of resource you need.");
  const criteria = parseCriteria(body.criteria, query);
  let answer = `I’ve set up a search for ${criteria.category === "All categories" ? "community resources" : criteria.category}${criteria.zip || criteria.city ? ` near ${criteria.zip || criteria.city}` : ""}${criteria.insurance !== "Any coverage" ? ` with ${criteria.insurance}` : ""}. Confirm coverage, availability, and eligibility with each organization.`;
  let ai = false;
  let aiWarning: string | undefined;
  if (env.ENABLE_WORKERS_AI === "true" && env.AI) {
    try {
      const result = await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast", {
        messages: [
          { role: "system", content: "You assist outpatient case managers searching for community and healthcare resources. Be concise, compassionate, and practical. Never claim providers accept insurance or have openings unless confirmed. Remind users to verify eligibility and not share patient identifiers. Do not give medical advice." },
          { role: "user", content: `User request: ${query}\nIn 1-2 sentences, briefly acknowledge the resource need and offer one practical verification tip. Do not add information that was not in the request.` },
        ],
        max_tokens: 120,
      });
      if (result && typeof result === "object" && "response" in result && typeof result.response === "string" && result.response.trim()) {
        answer = result.response.trim();
        ai = true;
      }
    } catch {
      aiWarning = "Workers AI is unavailable; deterministic filters were used instead.";
    }
  } else {
    aiWarning = "Workers AI is disabled or not configured; deterministic filters were used instead.";
  }
  return json({ answer, criteria, ai, aiWarning });
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api/config" && request.method === "GET") {
    return json({
      publicAccountsEnabled: env.ENABLE_PUBLIC_ACCOUNTS === "true" && Boolean(env.DB),
      liveWeatherEnabled: env.ENABLE_LIVE_WEATHER === "true",
      nppesLookupsEnabled: env.ENABLE_NPPES_LOOKUPS === "true",
      zipLookupEnabled: env.ENABLE_ZIP_LOOKUP === "true",
      workersAiEnabled: env.ENABLE_WORKERS_AI === "true" && Boolean(env.AI),
    });
  }
  if (url.pathname === "/api/search" && request.method === "POST") return search(request, env);
  if (url.pathname === "/api/assistant" && request.method === "POST") return assistant(request, env);
  if (url.pathname === "/api/auth/register" && request.method === "POST") return authRegister(request, env);
  if (url.pathname === "/api/auth/login" && request.method === "POST") return authLogin(request, env);
  if (url.pathname === "/api/auth/logout" && request.method === "POST") return authLogout(request, env);
  if (url.pathname === "/api/auth/me" && request.method === "GET") return json({ account: await authenticatedUser(request, env) });
  if (url.pathname === "/api/sync" && (request.method === "GET" || request.method === "PUT")) return syncData(request, env);
  if (url.pathname === "/api/portfolios" && (request.method === "GET" || request.method === "PUT")) return syncPortfolios(request, env);
  if (url.pathname.startsWith("/api/")) return badRequest("API endpoint not found.", 404);
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const pathname = new URL(request.url).pathname;
    if (isAccountEndpoint(pathname)) {
      if (env.ENABLE_PUBLIC_ACCOUNTS !== "true") return badRequest("Cloud accounts and sync are disabled for this public demo.", 403);
      if (!env.DB) return badRequest("Cloud accounts require a configured D1 database.", 503);
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, OPTIONS" } });
    try {
      return await handleApi(request, env);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      return json({ error: message }, 500);
    }
  },
};
