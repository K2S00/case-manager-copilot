import { describe, expect, it } from "vitest";
import { seedResources } from "../data/resources";
import { attachPortfolioResource, createPatientPortfolio, isPatientPortfolio, validateOutcomeNote, validatePortfolioDraft } from "./portfolio";
import type { PatientPortfolioDraft } from "../types";

const fictionalDraft: PatientPortfolioDraft = {
  city: "Portland",
  state: "OR",
  coverageType: "Medicaid",
  plan: "Example Health Plan",
  clinicalNeeds: ["dental care", "transportation"],
};

describe("fictional patient portfolios", () => {
  it("creates random demo reference codes and attaches referral outcomes", () => {
    const first = createPatientPortfolio(fictionalDraft);
    const second = createPatientPortfolio(fictionalDraft);
    expect(first.referenceCode).toMatch(/^DEMO-[A-F0-9]{8}$/);
    expect(second.referenceCode).not.toBe(first.referenceCode);

    const attached = attachPortfolioResource(first, seedResources[0], "Referred", "Follow up next week");
    expect(attached.resources).toHaveLength(1);
    expect(attached.resources[0]).toMatchObject({ resource: seedResources[0], status: "Referred", outcomeNotes: "Follow up next week" });
    expect(isPatientPortfolio(attached)).toBe(true);
  });

  it("blocks identifying details in portfolio fields and outcome notes", () => {
    expect(validatePortfolioDraft({ ...fictionalDraft, clinicalNeeds: ["Jane Doe needs dental support"] }))
      .toContain("Remove possible full name from clinical need tags.");
    expect(validateOutcomeNote("Follow up with Jane Doe at 555-222-9191")).toContain("Remove phone number from the outcome note.");
    expect(validateOutcomeNote("DOB 04/12/1980")).toContain("Remove date of birth or other full date from the outcome note.");
    expect(validateOutcomeNote("Send a letter to 123 Main Street")).toContain("Remove street address from the outcome note.");
    expect(validateOutcomeNote("Check member ID: AB12345")).toContain("Remove insurance/member ID from the outcome note.");
  });

  it("rejects malformed or non-demo portfolio records at the sync boundary", () => {
    const portfolio = createPatientPortfolio(fictionalDraft, "portfolio-test");
    expect(isPatientPortfolio(portfolio)).toBe(true);
    expect(isPatientPortfolio({ ...portfolio, referenceCode: "JD" })).toBe(false);
    expect(isPatientPortfolio({ ...portfolio, plan: "member ID: AB12345" })).toBe(false);
  });
});
