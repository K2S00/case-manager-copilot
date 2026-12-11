import { seedResources } from "../data/resources";
import { type Category, type InsuranceType, type Resource, type SearchCriteria } from "../types";

const aliases: Record<string, Category> = {
  doctor: "Primary care", "family doctor": "Primary care", "primary doctor": "Primary care",
  specialist: "Specialists", "specialty care": "Specialists", prescription: "Medication assistance",
  medication: "Medication assistance", medicine: "Medication assistance", "drug cost": "Medication assistance",
  ride: "Transportation", transport: "Transportation",   dentist: "Dental", dental: "Dental", therapy: "Behavioral health",
  therapist: "Behavioral health", "mental health": "Behavioral health", "home health": "Home health & DME",
  dme: "Home health & DME", wheelchair: "Home health & DME", housing: "Housing / shelter",
  shelter: "Housing / shelter", rent: "Housing / shelter", food: "Food assistance",
  groceries: "Food assistance", pantry: "Food assistance", lawyer: "Legal aid", "legal help": "Legal aid",
};

export function inferCategory(query: string): Category | undefined {
  const normalized = query.toLowerCase();
  return Object.entries(aliases).map(([term, category]) => ({ term, category, index: normalized.indexOf(term) }))
    .filter((match) => match.index >= 0)
    .sort((a, b) => a.index - b.index || b.term.length - a.term.length)[0]?.category;
}

export function inferInsurance(query: string): InsuranceType | undefined {
  const q = query.toLowerCase();
  if (q.includes("dual eligible") || q.includes("dual-eligible")) return "Dual eligible";
  if (q.includes("medicare advantage") || q.includes("ma plan")) return "Medicare Advantage";
  if (q.includes("medicare")) return "Medicare";
  if (q.includes("medicaid")) return "Medicaid";
  if (q.includes("uninsured") || q.includes("no insurance")) return "Uninsured";
  if (q.includes("self-pay") || q.includes("self pay")) return "Self-pay";
  if (q.includes("commercial") || q.includes("employer plan")) return "Commercial";
  return undefined;
}

export function parseConversationalQuery(query: string, previous: SearchCriteria): SearchCriteria {
  const next = { ...previous };
  const category = inferCategory(query);
  const insurance = inferInsurance(query);
  if (category) next.category = category;
  if (insurance) next.insurance = insurance;
  const zip = query.match(/\b\d{5}(?:-\d{4})?\b/);
  if (zip) {
    next.zip = zip[0].slice(0, 5);
    next.location = zip[0].slice(0, 5);
  }
  const radius = query.match(/\b(?:within|under|radius(?: of)?)\s+(\d{1,3})\s*(?:mi|miles)?\b/i);
  if (radius) next.radius = Math.min(250, Number(radius[1]));
  if (/sliding.scale|reduced.cost|low.cost|free/i.test(query)) next.slidingScale = true;
  if (/telehealth|virtual|online visit/i.test(query)) next.telehealth = true;
  if (/wheelchair|accessible|accessibility/i.test(query)) next.accessibility = [...new Set([...next.accessibility, "Wheelchair accessible"])];
  const languages = query.match(/\b(spanish|mandarin|chinese|arabic|vietnamese|french|asl|american sign language)\b/i);
  if (languages) next.language = languages[1];
  if (/\bnot accepting|closed to new|no longer accepting/i.test(query)) next.acceptingPatients = false;
  else if (/accepting new|new patients|taking patients/i.test(query)) next.acceptingPatients = true;
  return next;
}

export function searchSeedResources(criteria: SearchCriteria, query: string, data = seedResources): Resource[] {
  const effectiveCategory = criteria.category === "All categories" ? inferCategory(query) : criteria.category;
  const effectiveInsurance = criteria.insurance === "Any coverage" ? inferInsurance(query) : criteria.insurance;
  const terms = query.toLowerCase().split(/[\s,]+/).filter((term) => term.length > 2);
  return data.map((resource) => {
    let score = 0;
    const text = [resource.name, resource.category, resource.description, resource.locationHint, resource.source, ...resource.tags, ...resource.coverage].join(" ").toLowerCase();
    if (effectiveCategory && resource.category === effectiveCategory) score += 12;
    if (effectiveInsurance && resource.coverage.some((item) => item.toLowerCase().includes(effectiveInsurance.toLowerCase()))) score += 5;
    if (criteria.slidingScale && resource.coverage.includes("Sliding scale")) score += 8;
    for (const term of terms) if (text.includes(term)) score += 1;
    return { resource, score, text };
  }).filter(({ resource, score, text }) => {
    if (criteria.category !== "All categories" && resource.category !== criteria.category) return false;
    if (criteria.slidingScale && !resource.coverage.includes("Sliding scale") && !resource.tags.some((tag) => tag.includes("sliding scale"))) return false;
    if (effectiveInsurance && !resource.coverage.some((item) => item.toLowerCase().includes(effectiveInsurance.toLowerCase()) || item.toLowerCase() === "all coverage types")) return false;
    if (criteria.location.trim() && !resource.national && !text.includes(criteria.location.toLowerCase())) return false;
    return score > 0 || !query.trim();
  }).sort((a, b) => b.score - a.score || a.resource.name.localeCompare(b.resource.name)).map(({ resource }) => resource);
}

export function categoryFromTaxonomy(description: string): Category {
  const value = description.toLowerCase();
  if (/dentist|dental/.test(value)) return "Dental";
  if (/psychiatr|psycholog|behavioral|mental health|counsel/.test(value)) return "Behavioral health";
  if (/home health|home infusion|durable medical|medical equipment|hospice/.test(value)) return "Home health & DME";
  if (/pharmac|pharmacy/.test(value)) return "Medication assistance";
  if (/specialist|surgery|cardio|dermat|oncolog|orthop|neurolog|pediatric/.test(value)) return "Specialists";
  return "Primary care";
}
