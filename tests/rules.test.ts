/**
 * Jurisdiction rules: scoping, applicability and findings, tested directly
 * against clause text. No database.
 */
import { describe, expect, it } from "vitest";

import { getPack, getRule, JURISDICTION_PACKS } from "@/server/compliance/registry";
import {
  completedYears,
  readDaysPerWeek,
  ruleCovers,
  type ClauseInput,
  type ContractContext,
  type RegulationRule,
} from "@/server/compliance/rules";
import { parseNotice } from "@/server/compliance/jurisdictions/united-kingdom";
import { isValidSubdivision, requiresSubdivision, subdivisionName } from "@/shared/jurisdictions";

function context(overrides: Partial<ContractContext> = {}): ContractContext {
  return {
    contractId: "con_test",
    employeeId: "emp_test",
    employeeName: "Test Person",
    jobTitle: "Engineer",
    countryCode: "GB",
    subdivisionCode: "GB-ENG",
    entityName: "Test Ltd",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    termMonths: null,
    weeklyHours: 37.5,
    startDate: "2025-06-01",
    organizationHeadcount: 20,
    countryHeadcount: 3,
    daysPerWeek: 5,
    ...overrides,
  };
}

function clause(category: ClauseInput["category"], body: string): ClauseInput {
  return { id: "sec_test", category, heading: "Clause", body };
}

function rule(key: string): RegulationRule {
  const found = getRule(key);
  if (!found) throw new Error(`rule ${key} missing`);
  return found;
}

/** Ages a start date so the test does not depend on today's date. */
function yearsAgo(years: number, extraDays = 10): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  date.setUTCDate(date.getUTCDate() - extraDays);
  return date.toISOString().slice(0, 10);
}

describe("subdivision registry", () => {
  it("requires a subdivision for India, the United States and the United Kingdom only", () => {
    expect(requiresSubdivision("IN")).toBe(true);
    expect(requiresSubdivision("US")).toBe(true);
    expect(requiresSubdivision("GB")).toBe(true);
    expect(requiresSubdivision("DE")).toBe(false);
  });

  it("validates ISO 3166-2 codes against the right country", () => {
    expect(isValidSubdivision("US", "US-CA")).toBe(true);
    expect(isValidSubdivision("US", "GB-ENG")).toBe(false);
    expect(isValidSubdivision("GB", "GB-NIR")).toBe(true);
    expect(isValidSubdivision("IN", "IN-KA")).toBe(true);
    expect(isValidSubdivision("US", "US-XX")).toBe(false);
    expect(subdivisionName("US-DC")).toBe("District of Columbia");
  });

  it("scopes rules: national reaches every subdivision, state reaches only itself", () => {
    expect(ruleCovers(["US"], "US", "US-TX")).toBe(true);
    expect(ruleCovers(["US-CA"], "US", "US-CA")).toBe(true);
    expect(ruleCovers(["US-CA"], "US", "US-NY")).toBe(false);
    expect(ruleCovers(["US-CA"], "US", null)).toBe(false);
    expect(ruleCovers(undefined, "DE", null)).toBe(true);
  });
});

describe("helpers", () => {
  it("reads notice phrases as weeks", () => {
    expect(parseNotice("by giving three (3) days' written notice")?.weeks).toBeCloseTo(3 / 7);
    expect(parseNotice("by giving one month's written notice")?.weeks).toBe(4);
    expect(parseNotice("giving 2 weeks' notice")?.weeks).toBe(2);
    expect(parseNotice("giving five working days' notice")?.weeks).toBe(1);
    expect(parseNotice("no period stated")).toBeNull();
  });

  it("reads the working pattern", () => {
    expect(readDaysPerWeek("hours per week, Monday to Friday")).toBe(5);
    expect(readDaysPerWeek("works four (4) days per week")).toBe(4);
    expect(readDaysPerWeek("flexible hours")).toBeNull();
  });

  it("counts complete years of service", () => {
    expect(completedYears(new Date("2020-03-15T00:00:00Z"), new Date("2026-03-14T00:00:00Z"))).toBe(
      5,
    );
    expect(completedYears(new Date("2020-03-15T00:00:00Z"), new Date("2026-03-15T00:00:00Z"))).toBe(
      6,
    );
  });
});

describe("UK statutory annual leave", () => {
  const leave = rule("gb.wtr.annual-leave-minimum");

  it("does not apply without a nation or to contractors", () => {
    expect(leave.appliesTo(context({ subdivisionCode: null }))).toBe(false);
    expect(leave.appliesTo(context({ employmentType: "contractor" }))).toBe(false);
    expect(leave.appliesTo(context())).toBe(true);
  });

  it("flags 20 days including bank holidays on a five-day week as a discrepancy", () => {
    const finding = leave.evaluate(
      clause(
        "leave",
        "The Employee is entitled to twenty (20) days' paid annual leave, inclusive of public and bank holidays, in each holiday year.",
      ),
      context(),
    );
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.explanation).toMatch(/28 days/);
    expect(finding?.explanation).toMatch(/Working Time Regulations 1998/);
  });

  it("cites the Northern Ireland regulations for GB-NIR", () => {
    const finding = leave.evaluate(
      clause(
        "leave",
        "The Employee is entitled to 20 days' paid annual leave including bank holidays.",
      ),
      context({ subdivisionCode: "GB-NIR" }),
    );
    expect(finding?.explanation).toMatch(/Working Time Regulations \(Northern Ireland\) 2016/);
  });

  it("accepts 28 or more days", () => {
    expect(
      leave.evaluate(
        clause("leave", "The Employee is entitled to twenty-eight (28) days' paid annual leave."),
        context(),
      ),
    ).toBeNull();
  });

  it("asks for information when the working pattern or paid bank holidays are unknown", () => {
    expect(
      leave.evaluate(
        clause("leave", "The Employee is entitled to 20 days' annual leave."),
        context({ daysPerWeek: null }),
      )?.findingType,
    ).toBe("needs_information");
    expect(
      leave.evaluate(
        clause(
          "leave",
          "The Employee is entitled to 20 days' annual leave in addition to bank holidays.",
        ),
        context(),
      )?.findingType,
    ).toBe("needs_information");
  });

  it("pro-rates for a part-time pattern", () => {
    // 5.6 weeks x 3 days = 16.8 days
    expect(
      leave.evaluate(
        clause("leave", "The Employee is entitled to 17 days' paid annual leave."),
        context({ daysPerWeek: 3 }),
      ),
    ).toBeNull();
    expect(
      leave.evaluate(
        clause("leave", "The Employee is entitled to 15 days' paid annual leave."),
        context({ daysPerWeek: 3 }),
      )?.findingType,
    ).toBe("discrepancy");
  });
});

describe("UK statutory minimum notice", () => {
  const notice = rule("gb.era.minimum-notice");

  it("flags notice under one week", () => {
    const finding = notice.evaluate(
      clause(
        "notice_period",
        "Either party may terminate by giving three (3) days' written notice.",
      ),
      context(),
    );
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.explanation).toMatch(/section 86 of the Employment Rights Act 1996/);
  });

  it("cites Article 118 for Northern Ireland", () => {
    const finding = notice.evaluate(
      clause(
        "notice_period",
        "Either party may terminate by giving three (3) days' written notice.",
      ),
      context({ subdivisionCode: "GB-NIR" }),
    );
    expect(finding?.explanation).toMatch(
      /Article 118 of the Employment Rights \(Northern Ireland\) Order 1996/,
    );
  });

  it("scales with length of service", () => {
    const body = "Either party may terminate by giving two (2) weeks' written notice.";
    expect(
      notice.evaluate(clause("notice_period", body), context({ startDate: yearsAgo(1) })),
    ).toBeNull();
    const longService = notice.evaluate(
      clause("notice_period", body),
      context({ startDate: yearsAgo(5) }),
    );
    expect(longService?.findingType).toBe("discrepancy");
    expect(longService?.explanation).toMatch(/at least 5 weeks/);
  });

  it("caps the requirement at twelve weeks", () => {
    expect(
      notice.evaluate(
        clause(
          "notice_period",
          "Either party may terminate by giving three (3) months' written notice.",
        ),
        context({ startDate: yearsAgo(20) }),
      ),
    ).toBeNull();
  });

  it("does not treat summary dismissal for misconduct as a breach", () => {
    expect(
      notice.evaluate(
        clause(
          "termination",
          "The Company may terminate without notice in the case of gross misconduct.",
        ),
        context(),
      ),
    ).toBeNull();
  });

  it("asks for the start date when service decides the answer", () => {
    expect(
      notice.evaluate(
        clause("notice_period", "Either party may terminate by giving two (2) weeks' notice."),
        context({ startDate: null }),
      )?.findingType,
    ).toBe("needs_information");
  });
});

describe("California noncompete ban", () => {
  const noncompete = rule("us-ca.bpc-16600.noncompete-void");
  const body =
    "During employment and for a period of twelve (12) months following the termination of employment for any reason, the Employee shall not directly or indirectly engage in, or work for, any competing business anywhere in the United States.";

  it("applies in California only", () => {
    expect(noncompete.appliesTo(context({ countryCode: "US", subdivisionCode: "US-CA" }))).toBe(
      true,
    );
    expect(noncompete.appliesTo(context({ countryCode: "US", subdivisionCode: "US-NY" }))).toBe(
      false,
    );
    expect(noncompete.appliesTo(context({ countryCode: "US", subdivisionCode: null }))).toBe(false);
  });

  it("flags a post-employment restraint", () => {
    const finding = noncompete.evaluate(
      clause("non_compete", body),
      context({ countryCode: "US", subdivisionCode: "US-CA" }),
    );
    expect(finding?.findingType).toBe("discrepancy");
    expect(finding?.explanation).toMatch(/§16600/);
  });

  it("ignores a restriction limited to the period of employment", () => {
    expect(
      noncompete.evaluate(
        clause(
          "non_compete",
          "While employed, the Employee shall not work for a competing business.",
        ),
        context({ countryCode: "US", subdivisionCode: "US-CA" }),
      ),
    ).toBeNull();
  });
});

describe("FLSA overtime exemption", () => {
  const flsa = rule("us.flsa.overtime-exemption");

  it("asks for the exemption classification rather than concluding", () => {
    const finding = flsa.evaluate(
      clause(
        "working_hours",
        "The Employee is paid a salary and is not eligible for overtime pay.",
      ),
      context({ countryCode: "US", subdivisionCode: "US-TX" }),
    );
    expect(finding?.findingType).toBe("needs_information");
    expect(finding?.missingInformation?.join(" ")).toMatch(/29 CFR Part 541/);
    expect(flsa.remediate).toBeUndefined();
  });

  it("is silent when overtime is paid as the law requires", () => {
    expect(
      flsa.evaluate(
        clause("working_hours", "Any overtime due is paid at the rate the law requires."),
        context({ countryCode: "US", subdivisionCode: "US-TX" }),
      ),
    ).toBeNull();
  });
});

describe("India gratuity", () => {
  const gratuity = rule("in.css-2020.gratuity");
  const exclusion = "The Employee shall not be entitled to any gratuity.";

  it("leaves applicability unresolved below the recorded ten-employee threshold", () => {
    const finding = gratuity.evaluate(
      clause("benefits", exclusion),
      context({ countryCode: "IN", subdivisionCode: "IN-KA", countryHeadcount: 3 }),
    );
    expect(finding?.findingType).toBe("needs_information");
    expect(finding?.missingInformation?.length).toBe(2);
  });

  it("is a discrepancy once ten or more employees are on record", () => {
    expect(
      gratuity.evaluate(
        clause("benefits", exclusion),
        context({ countryCode: "IN", subdivisionCode: "IN-KA", countryHeadcount: 12 }),
      )?.findingType,
    ).toBe("discrepancy");
  });

  it("flags a qualifying period longer than five years and accepts one that follows the Code", () => {
    expect(
      gratuity.evaluate(
        clause("benefits", "Gratuity is payable only after seven (7) years of continuous service."),
        context({ countryCode: "IN", subdivisionCode: "IN-MH", countryHeadcount: 12 }),
      )?.findingType,
    ).toBe("discrepancy");
    expect(
      gratuity.evaluate(
        clause(
          "benefits",
          "Gratuity shall be paid in accordance with the Code on Social Security, 2020.",
        ),
        context({ countryCode: "IN", subdivisionCode: "IN-MH" }),
      ),
    ).toBeNull();
  });
});

describe("pack integrity", () => {
  const OFFICIAL = [
    "https://www.legislation.gov.uk/",
    "https://leginfo.legislature.ca.gov/",
    "https://www.ecfr.gov/",
    "https://www.pib.gov.in/",
  ];

  it.each(["IN", "US", "GB"])("%s: every active rule is verified and dated", (code) => {
    const pack = getPack(code);
    expect(pack).toBeDefined();
    for (const r of pack?.rules ?? []) {
      expect(r.verificationStatus, r.key).toBe("verified");
      expect(r.lastVerified, r.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.jurisdictions?.length, r.key).toBeGreaterThan(0);
    }
    expect(pack?.pendingTopics?.length).toBeGreaterThan(0);
  });

  it.each(["IN", "US", "GB"])(
    "%s: every provision record points at its rule and an official URL",
    (code) => {
      const pack = getPack(code);
      const baselines = (pack?.sources ?? []).flatMap((s) => s.baselines ?? []);
      expect(baselines.length).toBeGreaterThan(0);
      for (const baseline of baselines) {
        expect(
          pack?.rules.some((r) => r.key === baseline.ruleKey),
          baseline.externalId,
        ).toBe(true);
        expect(
          OFFICIAL.some((prefix) => baseline.sourceUrl.startsWith(prefix)),
          baseline.sourceUrl,
        ).toBe(true);
        expect(baseline.provision.length).toBeGreaterThan(10);
      }
    },
  );

  it("every active rule in every pack has a provision record or a legacy feed entry", () => {
    for (const pack of JURISDICTION_PACKS) {
      const keys = new Set(
        pack.sources.flatMap((s) => [
          ...s.entries.map((e) => e.ruleKey),
          ...(s.baselines ?? []).map((b) => b.ruleKey),
        ]),
      );
      for (const r of pack.rules) expect(keys.has(r.key), r.key).toBe(true);
    }
  });

  it("no new-jurisdiction source uses the illustrative sample feed", () => {
    for (const code of ["IN", "US", "GB"]) {
      for (const source of getPack(code)?.sources ?? []) {
        expect(source.connector, source.sourceName).not.toBe("static_feed");
        expect(source.entries, source.sourceName).toEqual([]);
      }
    }
  });
});

describe("remediations satisfy their own rule", () => {
  const cases: Array<[string, ClauseInput, ContractContext]> = [
    [
      "gb.wtr.annual-leave-minimum",
      clause(
        "leave",
        "The Employee is entitled to twenty (20) days' paid annual leave, inclusive of public and bank holidays, in each holiday year. The holiday year runs from 1 January to 31 December.",
      ),
      context(),
    ],
    [
      "gb.era.minimum-notice",
      clause(
        "notice_period",
        "After the first month of employment, either party may terminate the employment by giving three (3) days' written notice. Nothing in this clause prevents the Company from terminating the employment without notice in the case of gross misconduct.",
      ),
      context({ subdivisionCode: "GB-NIR", startDate: yearsAgo(4) }),
    ],
    [
      "us-ca.bpc-16600.noncompete-void",
      clause(
        "non_compete",
        "During employment and for a period of twelve (12) months following the termination of employment for any reason, the Employee shall not directly or indirectly engage in, or work for, any competing business anywhere in the United States.",
      ),
      context({ countryCode: "US", subdivisionCode: "US-CA" }),
    ],
    [
      "in.css-2020.gratuity",
      clause(
        "benefits",
        "The Employee shall be enrolled in the Company's group health insurance scheme. The Employee shall not be entitled to any gratuity.",
      ),
      context({ countryCode: "IN", subdivisionCode: "IN-KA", countryHeadcount: 15 }),
    ],
  ];

  it.each(cases)("%s", (key, original, ctx) => {
    const r = rule(key);
    const finding = r.evaluate(original, ctx);
    expect(finding?.findingType).toBe("discrepancy");
    const remediation = r.remediate?.(original, ctx, finding!);
    expect(remediation).toBeDefined();
    expect(remediation?.proposedClause).not.toBe(original.body);
    expect(r.evaluate({ ...original, body: remediation?.proposedClause ?? "" }, ctx)).toBeNull();
  });
});
