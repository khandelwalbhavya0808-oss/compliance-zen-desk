/**
 * India rule pack.
 *
 * Labour law is on the Concurrent List: Parliament enacts the four Labour Codes
 * and the states make their own rules and notify their own minimum wages,
 * working hours and shops-and-establishments requirements. This pack encodes
 * one central rule that has been verified, and registers the state-dependent
 * topics as coverage gaps until each state's notified figures are verified.
 *
 * Verified against official sources on 2026-10-12:
 *   - The Code on Wages 2019, Industrial Relations Code 2020, Code on Social
 *     Security 2020 and Occupational Safety, Health and Working Conditions Code
 *     2020 were brought into force on 21 November 2025 (PIB press release,
 *     PRID 2192463; Ministry of Labour & Employment FAQs).
 *   - Code on Social Security 2020, s.53: gratuity is payable on termination
 *     after not less than five years' continuous service (pro rata for
 *     fixed-term employees), at fifteen days' wages per completed year; s.56:
 *     payable within thirty days. First Schedule: Chapter V applies to factories,
 *     mines and similar, and to shops and establishments employing ten or more
 *     employees on any day of the preceding twelve months.
 *
 * None of the Indian sources expose an API, so they are monitored manually.
 */
import {
  readQuantity,
  sentenceContaining,
  type BaselineProvision,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";

const VERIFIED_ON = "2026-10-12";
const CODES_IN_FORCE = "2025-11-21";
const GRATUITY_HEADCOUNT_THRESHOLD = 10;

const GRATUITY_KEY = "in.css-2020.gratuity";

const EXCLUSION =
  /(not\s+(?:be\s+)?(?:entitled|eligible)\s+(?:to|for)\s+(?:any\s+)?gratuity|no\s+gratuity|gratuity\s+(?:shall|will)\s+not\s+be\s+(?:payable|paid))/i;

const gratuity: RegulationRule = {
  key: GRATUITY_KEY,
  countryCode: "IN",
  topic: "Gratuity",
  severity: "medium",
  clauseCategories: ["benefits", "termination", "compensation", "other"],
  contractImpact: "clause_change",
  jurisdictions: ["IN"],
  jurisdictionLevel: "central",
  verificationStatus: "verified",
  lastVerified: VERIFIED_ON,
  version: "1",
  requirements: [
    "Gratuity is payable on termination of employment after not less than five years' continuous service (Code on Social Security, 2020, s.53).",
    "For fixed-term employees gratuity is payable on a pro rata basis (s.53).",
    "Gratuity is calculated at fifteen days' wages for every completed year of service (s.53) and must be paid within thirty days of becoming payable (s.56).",
    "Chapter V applies to factories, mines and similar establishments, and to shops and establishments employing ten or more employees on any day of the preceding twelve months (First Schedule).",
    "The Labour Codes have been in force since 21 November 2025; the Ministry of Labour & Employment's FAQs state that service before that date is governed by the Payment of Gratuity Act, 1972.",
  ],
  applicabilityConditions: [
    "Chapter V applies only to establishments within the First Schedule — for a shop or establishment, ten or more employees on any day of the preceding twelve months.",
  ],
  appliesTo: (context) => context.countryCode === "IN" && context.employmentType !== "contractor",
  evaluate: (clause, context) => {
    if (!/gratuity/i.test(clause.body)) return null;
    const sentence = sentenceContaining(clause.body, /gratuity/i);

    const excluded = EXCLUSION.test(sentence);
    const years = /after|on completion|upon completion/i.test(sentence)
      ? readQuantity(sentence, /years?/)
      : null;
    const longerQualifying = years !== null && years > 5;
    if (!excluded && !longerQualifying) return null;

    const gap = excluded
      ? "excludes gratuity altogether"
      : `makes gratuity conditional on ${years} years' service, longer than the five years the Code requires`;

    if (context.countryHeadcount >= GRATUITY_HEADCOUNT_THRESHOLD) {
      return {
        affectedText: sentence,
        findingType: "discrepancy",
        explanation: `The clause ${gap}. Section 53 of the Code on Social Security, 2020 entitles an employee to gratuity after five years' continuous service, and the organisation has ${context.countryHeadcount} employees on record in India, which meets the ten-employee threshold in the First Schedule.`,
      };
    }

    return {
      affectedText: sentence,
      findingType: "needs_information",
      missingInformation: [
        "How many employees the Indian establishment employed on any day of the preceding twelve months (the First Schedule threshold for shops and establishments is ten).",
        "Whether the establishment is a factory, mine or other establishment covered by the First Schedule regardless of that threshold.",
      ],
      explanation: `The clause ${gap}. If Chapter V of the Code on Social Security, 2020 applies to the establishment, s.53 entitles the employee to gratuity after five years' continuous service and the clause cannot stand. Whether it applies depends on the establishment's headcount and type: only ${context.countryHeadcount} employee${
        context.countryHeadcount === 1 ? " is" : "s are"
      } on record in India, which may not be the whole establishment, so applicability is unresolved.`,
    };
  },
  remediate: (clause, _context, finding) => ({
    proposedClause: clause.body.replace(
      finding.affectedText,
      "The Employee shall be entitled to gratuity in accordance with Chapter V of the Code on Social Security, 2020, payable on termination of employment after not less than five years' continuous service (or on such other basis as the Code provides), calculated at fifteen days' wages for every completed year of service and paid within thirty days of becoming payable.",
    ),
    recommendedChange:
      "Replace the exclusion with an entitlement that follows Chapter V of the Code on Social Security, 2020.",
    reasoning:
      "Where Chapter V applies, a contract cannot reduce the statutory gratuity. Referring to the Code keeps the clause accurate if the rules change.",
    assumptions: [
      "The establishment falls within the First Schedule to the Code on Social Security, 2020.",
      "Any more generous gratuity scheme operated by the employer is unaffected.",
    ],
    confidence: 0.85,
  }),
};

const baselines: BaselineProvision[] = [
  {
    externalId: "baseline:in.css-2020.s53-s56",
    ruleKey: GRATUITY_KEY,
    topic: "Gratuity",
    title: "Gratuity under the Code on Social Security, 2020",
    description:
      "Gratuity is payable after five years' continuous service (pro rata for fixed-term employees) at fifteen days' wages per completed year, within thirty days.",
    provision: "Code on Social Security, 2020, sections 53 and 56 and the First Schedule",
    sourceUrl: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2192463",
    jurisdictionLevel: "central",
    subdivisionScope: null,
    severity: "medium",
    requirements: gratuity.requirements,
    effectiveDate: CODES_IN_FORCE,
    lastVerified: VERIFIED_ON,
  },
];

const STATES = ["IN-KA", "IN-MH", "IN-DL"];

export const indiaPack: JurisdictionPack = {
  countryCode: "IN",
  name: "India",
  rulePackVersion: "in-2026.10",
  rules: [gratuity],
  coverageNotes: [
    "One central rule is active and verified: gratuity under the Code on Social Security, 2020.",
    "Minimum wages, working hours, leave and notice depend on state rules and notifications that have not been verified, so contracts are not assessed against them.",
    "No Indian source offers an API. Every source is monitored manually and shows as such.",
  ],
  pendingTopics: [
    {
      key: "in.minimum-wages",
      topic: "Minimum wages (state-notified)",
      jurisdictions: ["IN", ...STATES],
      reason: "Rates are notified by each state and revised periodically; none have been verified.",
    },
    {
      key: "in.working-hours",
      topic: "Working hours and overtime",
      jurisdictions: ["IN", ...STATES],
      reason: "Limits depend on the OSH Code and state rules; not yet verified.",
    },
    {
      key: "in.leave",
      topic: "Annual and casual leave",
      jurisdictions: STATES,
      reason: "Entitlements depend on state shops-and-establishments law; not yet verified.",
    },
    {
      key: "in.notice-retrenchment",
      topic: "Notice and retrenchment",
      jurisdictions: ["IN"],
      reason: "Industrial Relations Code thresholds and state variations not yet verified.",
    },
    {
      key: "in.epf-esi",
      topic: "Provident fund and ESI contributions",
      jurisdictions: ["IN"],
      reason: "Contribution rates and wage ceilings not yet verified.",
    },
    {
      key: "in.maternity",
      topic: "Maternity benefit",
      jurisdictions: ["IN"],
      reason: "Entitlements under the Code on Social Security not yet verified.",
    },
  ],
  sources: [
    {
      key: "in-labour-ministry",
      sourceName: "Ministry of Labour & Employment",
      sourceUrl: "https://labour.gov.in/",
      sourceType: "ministry",
      authorityType: "ministry",
      jurisdictionLevel: "central",
      legalCategories: ["compensation", "benefits", "working_hours", "termination"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Labour Codes, rules and FAQs. No API; reviewed manually.",
      entries: [],
      baselines,
    },
    {
      key: "in-india-code",
      sourceName: "India Code",
      sourceUrl: "https://www.indiacode.nic.in/",
      sourceType: "legislature",
      authorityType: "legislature",
      jurisdictionLevel: "central",
      legalCategories: ["compensation", "benefits", "working_hours", "termination"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Official repository of central and state Acts. No API; reviewed manually.",
      entries: [],
    },
    {
      key: "in-egazette",
      sourceName: "e-Gazette of India",
      sourceUrl: "https://egazette.gov.in/",
      sourceType: "official_gazette",
      authorityType: "official_gazette",
      jurisdictionLevel: "central",
      legalCategories: ["compensation", "benefits", "working_hours"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Official notifications. No API; reviewed manually.",
      entries: [],
    },
    {
      key: "in-epfo",
      sourceName: "Employees' Provident Fund Organisation",
      sourceUrl: "https://www.epfindia.gov.in/",
      sourceType: "statutory_body",
      authorityType: "statutory_body",
      jurisdictionLevel: "central",
      legalCategories: ["benefits"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Reviewed manually.",
      entries: [],
    },
    {
      key: "in-esic",
      sourceName: "Employees' State Insurance Corporation",
      sourceUrl: "https://www.esic.gov.in/",
      sourceType: "statutory_body",
      authorityType: "statutory_body",
      jurisdictionLevel: "central",
      legalCategories: ["benefits"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Reviewed manually.",
      entries: [],
    },
    {
      key: "in-ka-labour",
      sourceName: "Karnataka Labour Department",
      sourceUrl: "https://labour.karnataka.gov.in/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "IN-KA",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "State notifications. Reviewed manually; no Karnataka rules are active yet.",
      entries: [],
    },
    {
      key: "in-mh-labour",
      sourceName: "Maharashtra Labour Department",
      sourceUrl: "https://mahakamgar.maharashtra.gov.in/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "IN-MH",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "State notifications. Reviewed manually; no Maharashtra rules are active yet.",
      entries: [],
    },
    {
      key: "in-dl-labour",
      sourceName: "Delhi Labour Department",
      sourceUrl: "https://labour.delhi.gov.in/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "state",
      subdivisionCode: "IN-DL",
      legalCategories: ["compensation", "working_hours", "leave"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "State notifications. Reviewed manually; no Delhi rules are active yet.",
      entries: [],
    },
  ],
};
