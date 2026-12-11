import { describe, expect, it } from "vitest";
import { seedResources } from "../data/resources";
import { inferCategory, inferInsurance, parseConversationalQuery, searchSeedResources } from "./search";
import { categories, defaultCriteria } from "../types";

describe("resource directory search", () => {
  it("includes a seed directory for every core category", () => {
    const seeded = new Set(seedResources.map((resource) => resource.category));
    expect(categories).toHaveLength(10);
    for (const category of categories) expect(seeded.has(category)).toBe(true);
  });

  it("recognizes resource and coverage needs in conversational requests", () => {
    expect(inferCategory("Need a dental clinic nearby")).toBe("Dental");
    expect(inferInsurance("Looking for food support for a dual-eligible member")).toBe("Dual eligible");
    const criteria = parseConversationalQuery("Spanish-speaking dentist accepting new patients with Medicaid near 94103 within 10 miles", defaultCriteria);
    expect(criteria).toMatchObject({
      category: "Dental",
      insurance: "Medicaid",
      zip: "94103",
      radius: 10,
      language: "Spanish",
      acceptingPatients: true,
    });
  });

  it("filters community referrals by category, coverage, and sliding-scale availability", () => {
    const matches = searchSeedResources({
      ...defaultCriteria,
      category: "Dental",
      insurance: "Uninsured",
      slidingScale: true,
    }, "");
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.every((item) => item.category === "Dental")).toBe(true);
    expect(matches.every((item) => item.coverage.includes("Sliding scale"))).toBe(true);
  });

  it("keeps all category and insurance cues from the query when filters are unset", () => {
    const matches = searchSeedResources(defaultCriteria, "housing shelter Medicaid");
    expect(matches.some((item) => item.category === "Housing / shelter")).toBe(true);
    expect(matches.every((item) => item.coverage.some((coverage) => coverage === "Medicaid" || coverage === "All coverage types"))).toBe(true);
    expect(inferInsurance("Medicare Advantage specialist")).toBe("Medicare Advantage");
  });
});
