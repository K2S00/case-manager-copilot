import { categories, type PatientPortfolio, type PatientPortfolioDraft, type PortfolioCoverage, type PortfolioResourceLink, type PortfolioStatus, type Resource } from "../types";

export const portfolioStatuses: PortfolioStatus[] = ["Referred", "Approved", "Completed", "Denied"];
export const portfolioCoverages: PortfolioCoverage[] = ["Medicare", "Medicare Advantage", "Medicaid", "Commercial", "Dual eligible", "Uninsured", "Self-pay"];

const privacyRules: Array<{ label: string; pattern: RegExp }> = [
  { label: "email address", pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i },
  { label: "web address", pattern: /\b(?:https?:\/\/|www\.)\S+/i },
  { label: "phone number", pattern: /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b|\b\d{10,11}\b/ },
  { label: "Social Security number", pattern: /\b\d{3}[- ]\d{2}[- ]\d{4}\b/ },
  { label: "date of birth or other full date", pattern: /\b(?:DOB|date of birth|birth date|born on|birthday)\b|\b(?:\d{1,2}[/-]\d{1,2}[/-](?:19|20)?\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})\b/i },
  { label: "street address", pattern: /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,4}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|way|highway|hwy|parkway|pkwy)\b/i },
  { label: "insurance/member ID", pattern: /\b(?:member|subscriber|policy|insurance|beneficiary|medical record|MRN|account|certificate|group)\s*(?:ID|number|no\.?|#)\s*[:#-]?\s*[A-Z0-9][A-Z0-9-]{3,}\b/i },
  { label: "IP address", pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/ },
];
const likelyFullName = /\b[A-Z][a-z'’-]{1,30}\s+[A-Z][a-z'’-]{1,30}\b/;

export function findSensitiveDetails(value: string, detectNames = true): string[] {
  const issues = privacyRules.filter(({ pattern }) => pattern.test(value)).map(({ label }) => label);
  if (detectNames && likelyFullName.test(value)) issues.push("possible full name");
  return [...new Set(issues)];
}

export function validatePortfolioDraft(draft: PatientPortfolioDraft): string[] {
  const issues: string[] = [];
  if (!draft || typeof draft !== "object") return ["Enter fictional demonstration portfolio details."];
  if (typeof draft.city !== "string" || typeof draft.state !== "string" || typeof draft.plan !== "string" || !Array.isArray(draft.clinicalNeeds)) {
    return ["Portfolio fields have an invalid format."];
  }
  if (!portfolioCoverages.includes(draft.coverageType)) issues.push("Choose a valid insurance coverage type.");
  if (draft.city.length > 80 || draft.state.length > 2) issues.push("City must be under 80 characters and state must be a two-letter code.");
  for (const [label, value] of [["city", draft.city], ["state", draft.state], ["insurance plan", draft.plan]] as const) {
    const detected = findSensitiveDetails(value, false);
    if (detected.length) issues.push(`Remove ${detected.join(", ")} from ${label}.`);
  }
  if (draft.plan.length > 120) issues.push("Plan name must be 120 characters or fewer.");
  if (draft.clinicalNeeds.length > 12) issues.push("Use no more than 12 general clinical need tags.");
  for (const tag of draft.clinicalNeeds) {
    if (typeof tag !== "string") {
      issues.push("Clinical need tags must be text.");
      continue;
    }
    if (!tag.trim() || tag.length > 80) issues.push("Each clinical need tag must be 1–80 characters.");
    const detected = findSensitiveDetails(tag);
    if (detected.length) issues.push(`Remove ${detected.join(", ")} from clinical need tags.`);
  }
  return [...new Set(issues)];
}

export function validateOutcomeNote(note: string): string[] {
  const issues = findSensitiveDetails(note);
  if (note.length > 500) issues.push("Outcome notes must be 500 characters or fewer.");
  return issues.map((issue) => `Remove ${issue} from the outcome note.`);
}

export function createPatientPortfolio(
  draft: PatientPortfolioDraft,
  id: string = crypto.randomUUID(),
  now = new Date().toISOString(),
): PatientPortfolio {
  const issues = validatePortfolioDraft(draft);
  if (issues.length) throw new Error(issues.join(" "));
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const referenceCode = `DEMO-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return { ...draft, referenceCode, clinicalNeeds: draft.clinicalNeeds.map((tag) => tag.trim()), id, resources: [], createdAt: now, updatedAt: now };
}

export function attachPortfolioResource(
  portfolio: PatientPortfolio,
  resource: Resource,
  status: PortfolioStatus = "Referred",
  outcomeNotes = "",
  now = new Date().toISOString(),
): PatientPortfolio {
  if (!portfolioStatuses.includes(status)) throw new Error("Choose a valid referral status.");
  const issues = validateOutcomeNote(outcomeNotes);
  if (issues.length) throw new Error(issues.join(" "));
  const existing = portfolio.resources.find((link) => link.resource.id === resource.id);
  const link: PortfolioResourceLink = existing
    ? { ...existing, resource, status, outcomeNotes: outcomeNotes.trim(), attachedAt: now }
    : { id: crypto.randomUUID(), resource, status, outcomeNotes: outcomeNotes.trim(), attachedAt: now };
  return {
    ...portfolio,
    resources: existing
      ? portfolio.resources.map((item) => item.id === existing.id ? link : item)
      : [link, ...portfolio.resources],
    updatedAt: now,
  };
}

export function updatePortfolioResource(
  portfolio: PatientPortfolio,
  linkId: string,
  patch: Partial<Pick<PortfolioResourceLink, "status" | "outcomeNotes">>,
  now = new Date().toISOString(),
): PatientPortfolio {
  const link = portfolio.resources.find((item) => item.id === linkId);
  if (!link) throw new Error("The resource is not attached to this portfolio.");
  if (patch.status && !portfolioStatuses.includes(patch.status)) throw new Error("Choose a valid referral status.");
  if (patch.outcomeNotes !== undefined) {
    const issues = validateOutcomeNote(patch.outcomeNotes);
    if (issues.length) throw new Error(issues.join(" "));
  }
  return {
    ...portfolio,
    resources: portfolio.resources.map((item) => item.id === linkId ? { ...item, ...patch } : item),
    updatedAt: now,
  };
}

export function detachPortfolioResource(portfolio: PatientPortfolio, linkId: string, now = new Date().toISOString()): PatientPortfolio {
  return { ...portfolio, resources: portfolio.resources.filter((item) => item.id !== linkId), updatedAt: now };
}

export function isPatientPortfolio(value: unknown): value is PatientPortfolio {
  if (!value || typeof value !== "object") return false;
  const portfolio = value as Partial<PatientPortfolio>;
  if (
    typeof portfolio.id !== "string" || typeof portfolio.referenceCode !== "string"
    || typeof portfolio.city !== "string" || typeof portfolio.state !== "string"
    || typeof portfolio.coverageType !== "string" || typeof portfolio.plan !== "string"
    || !Array.isArray(portfolio.clinicalNeeds) || !Array.isArray(portfolio.resources)
    || typeof portfolio.createdAt !== "string" || typeof portfolio.updatedAt !== "string"
  ) return false;
  if (!/^DEMO-[A-F0-9]{8}$/.test(portfolio.referenceCode) || !portfolioCoverages.includes(portfolio.coverageType as PortfolioCoverage)) return false;
  const draft: PatientPortfolioDraft = {
    city: portfolio.city, state: portfolio.state,
    coverageType: portfolio.coverageType as PortfolioCoverage, plan: portfolio.plan, clinicalNeeds: portfolio.clinicalNeeds as string[],
  };
  if (validatePortfolioDraft(draft).length) return false;
  return portfolio.resources.every((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const link = entry as Partial<PortfolioResourceLink>;
    if (
      typeof link.id !== "string" || typeof link.attachedAt !== "string"
      || typeof link.outcomeNotes !== "string" || !portfolioStatuses.includes(link.status as PortfolioStatus)
      || !link.resource         || typeof link.resource !== "object"
    ) return false;
    const resource = link.resource as Resource;
    return typeof resource.id === "string" && typeof resource.name === "string"
      && categories.includes(resource.category) && validateOutcomeNote(link.outcomeNotes).length === 0;
  });
}
