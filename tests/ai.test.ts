/**
 * AI output validation: answers may cite only the supplied evidence, never
 * certify themselves, and always require review.
 */
import { describe, expect, it } from "vitest";

import {
  extractCitations,
  unsupportedCitations,
  unsupportedUrls,
  validateAnalysis,
} from "@/server/ai/schema";
import { buildUserPrompt, evidenceFor, SYSTEM_PROMPT } from "@/server/ai/prompts";
import type { AnalysisInput } from "@/server/ai/provider";

const CLAUSE =
  "After the first month of employment, either party may terminate the employment by giving three (3) days' written notice.";

const input: AnalysisInput = {
  countryCode: "GB",
  countryName: "United Kingdom",
  subdivisionCode: "GB-NIR",
  subdivisionName: "Northern Ireland",
  governingLaw: "Northern Ireland",
  ruleKey: "gb.era.minimum-notice",
  flaggedText: CLAUSE,
  change: {
    title: "Minimum notice of termination — Northern Ireland",
    topic: "Statutory minimum notice",
    description:
      "After one month's continuous employment the employer must give at least one week's notice.",
    sourceReference: "Employment Rights (Northern Ireland) Order 1996 (SI 1996/1919), Article 118",
    publicationDate: "2026-10-12",
    effectiveDate: null,
    severity: "high",
    requirements: ["At least one week's notice under two years' continuous employment."],
  },
  legalSource: {
    provision: "Employment Rights (Northern Ireland) Order 1996 (SI 1996/1919), Article 118",
    url: "https://www.legislation.gov.uk/nisi/1996/1919/article/118",
    verificationStatus: "verified",
    verifiedAt: "2026-10-12",
    jurisdictionLevel: "nation",
    changeKind: "baseline",
  },
  finding: {
    type: "discrepancy",
    explanation: "Three days is below the one-week minimum.",
    missingInformation: [],
  },
  applicabilityConditions: ["Depends on continuous employment."],
  employee: {
    jobTitle: "Support Specialist",
    entityName: "Northbeam UK Ltd",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 37.5,
    termMonths: null,
    startDate: "2025-05-19",
    organizationHeadcount: 21,
    countryHeadcount: 3,
    daysPerWeek: 5,
  },
  clause: { category: "notice_period", heading: "8. Notice Period", body: CLAUSE },
  contractId: "con_x",
  employeeId: "emp_x",
  employeeName: "George Wilson",
};

function answer(overrides: Record<string, unknown> = {}) {
  return {
    summary: "Article 118 sets a minimum notice period that this clause falls below.",
    affected_clause: "8. Notice Period",
    compliance_issue: "Three days is shorter than the one week required by Article 118.",
    explanation:
      "Under Article 118 of the Employment Rights (Northern Ireland) Order 1996 the employer must give at least one week.",
    recommended_change: "Raise the notice period to one week.",
    proposed_clause:
      "After the first month of employment, either party may terminate the employment by giving one week's written notice.",
    assumptions: ["The start date on record is correct."],
    confidence: 0.8,
    review_required: false,
    ...overrides,
  };
}

const evidence = evidenceFor(input);

describe("citation extraction", () => {
  it("finds section, article, regulation, CFR and year references", () => {
    expect(
      extractCitations(
        "section 86, Article 118, reg. 13A, §16600.5, 29 CFR Part 541, Employment Rights Act 1996",
      ).sort(),
    ).toEqual(["118", "13a", "16600.5", "1996", "29", "541", "86"].sort());
  });

  it("flags citations absent from the evidence", () => {
    expect(unsupportedCitations("Article 118 of the 1996 Order", evidence.text)).toEqual([]);
    expect(
      unsupportedCitations("section 86 of the Employment Rights Act 1996", evidence.text),
    ).toEqual(["86"]);
  });

  it("flags URLs other than the official source", () => {
    expect(
      unsupportedUrls(
        "see https://www.legislation.gov.uk/nisi/1996/1919/article/118",
        evidence.urls,
      ),
    ).toEqual([]);
    expect(unsupportedUrls("see https://example-law-blog.com/notice", evidence.urls)).toHaveLength(
      1,
    );
  });
});

describe("validateAnalysis with evidence", () => {
  it("accepts an answer grounded in the supplied provision and forces review", () => {
    const output = validateAnalysis(answer(), { originalClause: CLAUSE, evidence });
    expect(output.review_required).toBe(true);
  });

  it("rejects an answer that cites the Great Britain statute for a Northern Ireland employee", () => {
    expect(() =>
      validateAnalysis(
        answer({
          explanation:
            "Section 86 of the Employment Rights Act 1996 requires the employer to give at least one week.",
        }),
        { originalClause: CLAUSE, evidence },
      ),
    ).toThrow(/not in the verified source/);
  });

  it("rejects an invented provision hidden in the proposed wording", () => {
    expect(() =>
      validateAnalysis(
        answer({
          proposed_clause:
            "After the first month of employment, either party may terminate the employment by giving notice in accordance with Article 121A.",
        }),
        { originalClause: CLAUSE, evidence },
      ),
    ).toThrow(/not in the verified source/);
  });

  it("rejects a foreign URL", () => {
    expect(() =>
      validateAnalysis(
        answer({ summary: "See https://example-law-blog.com/ni-notice for details on notice." }),
        {
          originalClause: CLAUSE,
          evidence,
        },
      ),
    ).toThrow(/web address/);
  });

  it("rejects an answer that concludes no change is required", () => {
    expect(() =>
      validateAnalysis(answer({ finding_assessment: "no_change_required" }), {
        originalClause: CLAUSE,
        evidence,
      }),
    ).toThrow(/no change is required/);
  });

  it("carries unresolved questions into the assumptions shown to the reviewer", () => {
    const output = validateAnalysis(
      answer({ unresolved_questions: ["Whether the employee's start date is accurate."] }),
      { originalClause: CLAUSE, evidence },
    );
    expect(output.assumptions).toContain(
      "Unresolved: Whether the employee's start date is accurate.",
    );
  });

  it("still rejects an unchanged clause", () => {
    expect(() =>
      validateAnalysis(answer({ proposed_clause: CLAUSE }), { originalClause: CLAUSE, evidence }),
    ).toThrow(/no change/);
  });
});

describe("prompt", () => {
  it("passes the legal source, its verification and the finding to the model", () => {
    const prompt = buildUserPrompt(input);
    expect(prompt).toContain("<legal_source>");
    expect(prompt).toContain("Article 118");
    expect(prompt).toContain("https://www.legislation.gov.uk/nisi/1996/1919/article/118");
    expect(prompt).toContain("Verified provision");
    expect(prompt).toContain("Northern Ireland (GB-NIR)");
    expect(prompt).toContain('<system_finding type="discrepancy">');
    expect(prompt).toContain("In force (commencement date not recorded)");
  });

  it("instructs the model to cite nothing beyond the supplied source", () => {
    expect(SYSTEM_PROMPT).toMatch(/Do not cite any other statute/);
    expect(SYSTEM_PROMPT).toMatch(/unresolved_questions/);
    expect(SYSTEM_PROMPT).toMatch(/jurisdiction level/i);
  });
});
