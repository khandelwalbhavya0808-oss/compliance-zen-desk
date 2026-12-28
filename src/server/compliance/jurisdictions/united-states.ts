/**
 * United States rule pack.
 *
 * US employment law sits at three levels — federal, state and local — and a
 * rule is scoped to the level it comes from. A federal rule reaches every
 * state; a California rule reaches only employees recorded in US-CA, and never
 * an employee whose state is unknown.
 *
 * Verified against official sources on 2026-10-12:
 *   - Fair Labor Standards Act, 29 U.S.C. §207(a)(1) (and 29 CFR 778.107):
 *     non-exempt employees are paid at least one and one-half times the regular
 *     rate for hours worked over 40 in a workweek. Exemptions: 29 CFR Part 541.
 *     Salary-threshold figures are deliberately not used.
 *   - California Business and Professions Code §16600 (noncompetition
 *     agreements void, read broadly per AB 1076), §16600.5 (SB 699: void and
 *     unenforceable regardless of where and when signed; effective 1 January
 *     2024) and §16600.1 (AB 1076: notice to affected current and former
 *     employees by 14 February 2024).
 */
import {
  sentenceContaining,
  type BaselineProvision,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";

const VERIFIED_ON = "2026-10-12";

/* ------------------------------------------------- FLSA overtime (federal) --- */

const FLSA_KEY = "us.flsa.overtime-exemption";

const NO_OVERTIME =
  /(not\s+(?:be\s+)?(?:eligible|entitled)\s+(?:for|to)\s+(?:any\s+)?overtime|no\s+overtime\s+(?:pay|compensation|will|shall|is)|overtime\s+(?:will|shall)\s+not\s+be\s+(?:paid|compensated)|without\s+(?:additional|overtime)\s+(?:pay|compensation)|exempt\s+from\s+overtime)/i;

const flsaOvertime: RegulationRule = {
  key: FLSA_KEY,
  countryCode: "US",
  topic: "Overtime pay and exemption status",
  severity: "high",
  clauseCategories: ["working_hours", "compensation"],
  contractImpact: "clause_change",
  jurisdictions: ["US"],
  jurisdictionLevel: "federal",
  verificationStatus: "verified",
  lastVerified: VERIFIED_ON,
  version: "1",
  requirements: [
    "Non-exempt employees must be paid at least one and one-half times their regular rate for hours worked over 40 in a workweek (29 U.S.C. §207(a)(1)).",
    "An employee is excluded from overtime only if they meet an exemption in 29 CFR Part 541 (for example the executive, administrative or professional exemptions), which depends on duties and salary basis.",
    "A contract statement that overtime is not paid does not itself create an exemption.",
  ],
  applicabilityConditions: [
    "Whether the employee is exempt under 29 CFR Part 541 decides whether the overtime requirement applies.",
    "State law may impose additional overtime rules; none are assessed by this rule.",
  ],
  appliesTo: (context) => context.countryCode === "US" && context.employmentType !== "contractor",
  evaluate: (clause) => {
    if (!NO_OVERTIME.test(clause.body)) return null;
    return {
      affectedText: sentenceContaining(clause.body, NO_OVERTIME),
      findingType: "needs_information",
      missingInformation: [
        "Whether the employee is classified as exempt under 29 CFR Part 541, and which exemption is relied on.",
        "The duties and salary-basis facts supporting that classification.",
      ],
      explanation:
        "The clause says overtime is not paid. Under the Fair Labor Standards Act that is lawful only if the employee meets an exemption in 29 CFR Part 541; otherwise hours over 40 in a workweek must be paid at one and one-half times the regular rate. No exemption classification is recorded for this employee, so the clause cannot be confirmed or corrected until it is.",
    };
  },
};

/* ------------------------------------- California noncompete (state level) --- */

const CA_NONCOMPETE_KEY = "us-ca.bpc-16600.noncompete-void";

const RESTRAINT = /non-?compet|not\s+(?:directly\s+or\s+indirectly\s+)?(?:engage|compete|work)/i;
const POST_EMPLOYMENT =
  /(after|following|for\s+a\s+period\s+of)[^.]{0,80}(termination|end\s+of\s+(?:the\s+|their\s+|his\s+|her\s+)?employment|employment\s+ends|cessation)/i;

const californiaNoncompete: RegulationRule = {
  key: CA_NONCOMPETE_KEY,
  countryCode: "US",
  topic: "Noncompete agreements",
  severity: "high",
  clauseCategories: ["non_compete", "confidentiality", "termination", "other"],
  contractImpact: "clause_change",
  jurisdictions: ["US-CA"],
  jurisdictionLevel: "state",
  verificationStatus: "verified",
  lastVerified: VERIFIED_ON,
  version: "1",
  requirements: [
    "Every contract by which anyone is restrained from engaging in a lawful profession, trade or business of any kind is void, except as the statute expressly provides (Bus. & Prof. Code §16600), and this is read broadly to cover noncompete clauses in employment contracts.",
    "A noncompete contract is unenforceable regardless of where and when it was signed, and an employer may not enter into or attempt to enforce one (Bus. & Prof. Code §16600.5, in effect from 1 January 2024).",
    "Employers had to notify, by 14 February 2024, current employees and former employees employed after 1 January 2022 whose contracts contain a noncompete clause that the clause is void (Bus. & Prof. Code §16600.1).",
  ],
  applicabilityConditions: [
    "Applies to employees working in California (US-CA). The statutory exceptions for the sale of a business or dissolution of a partnership are not assessed.",
  ],
  appliesTo: (context) => context.countryCode === "US" && context.subdivisionCode === "US-CA",
  evaluate: (clause) => {
    if (!RESTRAINT.test(clause.body) || !POST_EMPLOYMENT.test(clause.body)) return null;
    if (!/compet/i.test(clause.body)) return null;
    return {
      affectedText: sentenceContaining(clause.body, /compet/i),
      findingType: "discrepancy",
      explanation:
        "The clause restricts the employee from competing after the employment ends. For an employee working in California, Business and Professions Code §16600 makes such a restraint void, and §16600.5 makes it unenforceable regardless of where it was signed and bars the employer from attempting to enforce it. The clause should be removed, and whether the §16600.1 notice was sent should be confirmed.",
    };
  },
  remediate: (clause) => ({
    proposedClause:
      "The Employee is not subject to any restriction on engaging in a lawful profession, trade or business of any kind after the employment ends. Nothing in this clause limits the Employee's continuing obligations in respect of the Company's trade secrets and confidential information under this Agreement.",
    recommendedChange:
      "Remove the post-employment noncompete and keep only the protection of trade secrets and confidential information.",
    reasoning: `The existing clause ("${clause.heading}") imposes a restraint that is void for a California employee. Protection of trade secrets is preserved by reference to the confidentiality obligations rather than by a restraint on future work.`,
    assumptions: [
      "The Agreement contains a separate confidentiality clause that protects trade secrets.",
      "Whether the notice required by Bus. & Prof. Code §16600.1 was sent to this employee is not recorded and must be confirmed separately.",
    ],
    confidence: 0.9,
  }),
};

/* ------------------------------------------------- provision records --- */

const baselines: BaselineProvision[] = [
  {
    externalId: "baseline:us.flsa.207a1",
    ruleKey: FLSA_KEY,
    topic: "Overtime pay and exemption status",
    title: "Federal overtime requirement and exemptions",
    description:
      "Non-exempt employees are paid at least one and one-half times the regular rate for hours over 40 in a workweek; exemptions are set out in 29 CFR Part 541.",
    provision: "Fair Labor Standards Act, 29 U.S.C. §207(a)(1); 29 CFR Part 541",
    sourceUrl: "https://www.ecfr.gov/current/title-29/part-541",
    jurisdictionLevel: "federal",
    subdivisionScope: null,
    severity: "high",
    requirements: flsaOvertime.requirements,
    effectiveDate: null,
    lastVerified: VERIFIED_ON,
  },
];

const californiaBaselines: BaselineProvision[] = [
  {
    externalId: "baseline:us-ca.bpc.16600-16600.5",
    ruleKey: CA_NONCOMPETE_KEY,
    topic: "Noncompete agreements",
    title: "Noncompete agreements void and unenforceable — California",
    description:
      "Noncompete clauses in employment contracts are void in California and unenforceable regardless of where they were signed; affected employees had to be notified by 14 February 2024.",
    provision: "California Business and Professions Code §§16600, 16600.1 and 16600.5",
    sourceUrl:
      "https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=BPC&sectionNum=16600.5",
    jurisdictionLevel: "state",
    subdivisionScope: ["US-CA"],
    severity: "high",
    requirements: californiaNoncompete.requirements,
    effectiveDate: "2024-01-01",
    lastVerified: VERIFIED_ON,
  },
];

export const unitedStatesPack: JurisdictionPack = {
  countryCode: "US",
  name: "United States",
  rulePackVersion: "us-2026.10",
  rules: [flsaOvertime, californiaNoncompete],
  coverageNotes: [
    "Federal rules apply to every state; state rules apply only to employees recorded in that state.",
    "Active verified rules: FLSA overtime and exemption status (federal) and the California noncompete ban (US-CA).",
    "New York and Texas have no active state rules yet. Contracts there are checked against federal rules only.",
    "Local (city and county) ordinances are not assessed.",
  ],
  pendingTopics: [
    {
      key: "us.minimum-wage",
      topic: "Federal and state minimum wage",
      jurisdictions: ["US", "US-CA", "US-NY", "US-TX"],
      reason:
        "Current rates, including state and local rates, have not been verified for this pack.",
    },
    {
      key: "us-ca.labor-code-510",
      topic: "California daily overtime",
      jurisdictions: ["US-CA"],
      reason:
        "Labor Code §510 thresholds not yet verified against the official text (leginfo blocks automated access).",
    },
    {
      key: "us-ca.paid-sick-leave",
      topic: "California paid sick leave",
      jurisdictions: ["US-CA"],
      reason: "Accrual and minimum-use figures not yet verified.",
    },
    {
      key: "us-ny.labor-law-195",
      topic: "New York wage notice requirements",
      jurisdictions: ["US-NY"],
      reason: "Labor Law §195 notice content not yet verified.",
    },
    {
      key: "us-ny.restrictive-covenants",
      topic: "New York noncompete rules",
      jurisdictions: ["US-NY"],
      reason: "No statewide statutory rule verified; enforceability is decided case by case.",
    },
    {
      key: "us-tx.payday-law",
      topic: "Texas Payday Law",
      jurisdictions: ["US-TX"],
      reason:
        "Not yet verified; the Texas Workforce Commission site could not be reached from the monitoring environment.",
    },
    {
      key: "us.flsa.salary-threshold",
      topic: "FLSA exemption salary level",
      jurisdictions: ["US"],
      reason:
        "The applicable salary level has been subject to rulemaking and litigation; no figure is used.",
    },
  ],
  sources: [
    {
      key: "us-federal-register-whd",
      sourceName: "Federal Register — Wage and Hour Division",
      sourceUrl: "https://www.federalregister.gov/agencies/wage-and-hour-division",
      sourceType: "official_gazette",
      authorityType: "official_gazette",
      jurisdictionLevel: "federal",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "federal_register_api",
      retrievalMethod: "api",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "FederalRegister.gov API v1 (no key required). One request per check for the 20 newest documents; documents older than 120 days are snapshotted but not raised as changes.",
      config: { agency: "wage-and-hour-division" },
      entries: [],
    },
    {
      key: "us-federal-register-eeoc",
      sourceName: "Federal Register — Equal Employment Opportunity Commission",
      sourceUrl: "https://www.federalregister.gov/agencies/equal-employment-opportunity-commission",
      sourceType: "official_gazette",
      authorityType: "official_gazette",
      jurisdictionLevel: "federal",
      legalCategories: ["employee_rights"],
      connector: "federal_register_api",
      retrievalMethod: "api",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "FederalRegister.gov API v1 (no key required). One request per check.",
      config: { agency: "equal-employment-opportunity-commission" },
      entries: [],
    },
    {
      key: "us-ecfr-title-29",
      sourceName: "eCFR — Title 29 (Labor)",
      sourceUrl: "https://www.ecfr.gov/current/title-29",
      sourceType: "official_gazette",
      authorityType: "official_gazette",
      jurisdictionLevel: "federal",
      legalCategories: ["compensation", "working_hours"],
      connector: "ecfr_versioner",
      retrievalMethod: "api",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "eCFR versioner API (no key). One request per check; the title's latest amendment date is compared with the stored snapshot.",
      config: { title: 29 },
      entries: [],
      baselines,
    },
    {
      key: "us-dol-whd",
      sourceName: "U.S. Department of Labor — Wage and Hour Division",
      sourceUrl: "https://www.dol.gov/agencies/whd",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "federal",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "access_restricted",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "Official guidance. Returns HTTP 403 to automated clients, so it is reviewed manually; rule changes are caught through the Federal Register.",
      entries: [],
    },
    {
      key: "us-eeoc",
      sourceName: "U.S. Equal Employment Opportunity Commission",
      sourceUrl: "https://www.eeoc.gov/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "federal",
      legalCategories: ["employee_rights"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Guidance reviewed manually; rulemaking is caught through the Federal Register.",
      entries: [],
    },
    {
      key: "us-osha",
      sourceName: "Occupational Safety and Health Administration",
      sourceUrl: "https://www.osha.gov/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "federal",
      legalCategories: ["working_hours"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Reviewed manually.",
      entries: [],
    },
    {
      key: "us-ca-leginfo",
      sourceName: "California Legislative Information",
      sourceUrl: "https://leginfo.legislature.ca.gov/",
      sourceType: "legislature",
      authorityType: "legislature",
      jurisdictionLevel: "state",
      subdivisionCode: "US-CA",
      legalCategories: ["non_compete", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "access_restricted",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "Official California codes. Returns HTTP 403 to automated clients; reviewed manually.",
      entries: [],
      baselines: californiaBaselines,
    },
    {
      key: "us-ca-dir",
      sourceName: "California Department of Industrial Relations",
      sourceUrl: "https://www.dir.ca.gov/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "US-CA",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Reviewed manually.",
      entries: [],
    },
    {
      key: "us-ny-dol",
      sourceName: "New York State Department of Labor",
      sourceUrl: "https://dol.ny.gov/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "US-NY",
      legalCategories: ["compensation", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Reviewed manually. No New York rules are active yet.",
      entries: [],
    },
    {
      key: "us-tx-twc",
      sourceName: "Texas Workforce Commission",
      sourceUrl: "https://www.twc.texas.gov/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "US-TX",
      legalCategories: ["compensation"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "unverified",
      accessNotes:
        "The site timed out from the monitoring environment, so reachability is unconfirmed. No Texas rules are active.",
      entries: [],
    },
  ],
};
