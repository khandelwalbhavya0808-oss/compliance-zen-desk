/**
 * United Kingdom rule pack.
 *
 * Employment law is reserved for Great Britain (England, Wales and Scotland
 * share one statute book) and devolved to Northern Ireland, which has its own
 * instruments. Each rule therefore carries two provision records — one scoped
 * to GB-ENG/GB-WLS/GB-SCT and one to GB-NIR — and an issue always cites the one
 * that matches the employee's nation.
 *
 * Verified against the official text on 2026-10-12:
 *   - Working Time Regulations 1998 (SI 1998/1833), regs 13 and 13A: 4 weeks +
 *     1.6 weeks = 5.6 weeks' annual leave, capped at 28 days; bank holidays may
 *     count towards it (GOV.UK "Holiday entitlement").
 *   - Working Time Regulations (Northern Ireland) 2016 (SR 2016/49), regs 15 and
 *     16: the same 5.6 weeks / 28-day minimum (nidirect).
 *   - Employment Rights Act 1996, s.86, and Employment Rights (Northern Ireland)
 *     Order 1996 (SI 1996/1919), Art. 118: after one month's continuous
 *     employment, at least one week's notice under two years' service, one week
 *     per complete year from two to twelve years, twelve weeks from twelve
 *     years. Either party's right to terminate without notice for the other's
 *     conduct is unaffected.
 *
 * Commencement dates of these provisions were not re-verified, so their records
 * carry no effective date and are shown as "in force".
 */
import { GREAT_BRITAIN } from "@/shared/jurisdictions";
import {
  completedYears,
  parseDate,
  readQuantity,
  sentenceContaining,
  type BaselineProvision,
  type ContractContext,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";

const VERIFIED_ON = "2026-10-12";
const STATUTORY_LEAVE_CAP = 28;
const STATUTORY_LEAVE_WEEKS = 5.6;

const isNorthernIreland = (context: Pick<ContractContext, "subdivisionCode">) =>
  context.subdivisionCode === "GB-NIR";

const LEAVE_INSTRUMENT = {
  gb: "the Working Time Regulations 1998",
  ni: "the Working Time Regulations (Northern Ireland) 2016",
};

const NOTICE_INSTRUMENT = {
  gb: "section 86 of the Employment Rights Act 1996",
  ni: "Article 118 of the Employment Rights (Northern Ireland) Order 1996",
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fourteen: 14,
  thirty: 30,
};

/* --------------------------------------------------------- annual leave --- */

const ANNUAL_LEAVE_KEY = "gb.wtr.annual-leave-minimum";

const annualLeave: RegulationRule = {
  key: ANNUAL_LEAVE_KEY,
  countryCode: "GB",
  topic: "Statutory annual leave",
  severity: "high",
  clauseCategories: ["leave"],
  contractImpact: "clause_change",
  jurisdictions: ["GB"],
  jurisdictionLevel: "national",
  verificationStatus: "verified",
  lastVerified: VERIFIED_ON,
  version: "1",
  requirements: [
    "A worker is entitled to at least 5.6 weeks' paid annual leave in each leave year (4 weeks plus an additional 1.6 weeks).",
    "The combined entitlement is capped at 28 days, so a worker on a five-day week is entitled to 28 days.",
    "Bank and public holidays may be counted towards the 5.6 weeks; there is no separate statutory right to paid bank holidays.",
    "A contract may give more than the statutory minimum but not less.",
  ],
  applicabilityConditions: [
    "Applies to workers, not to genuinely self-employed contractors.",
    "The day-count minimum depends on the number of days worked per week (5.6 × days per week, capped at 28).",
  ],
  appliesTo: (context) =>
    context.countryCode === "GB" &&
    context.subdivisionCode !== null &&
    context.employmentType !== "contractor",
  evaluate: (clause, context) => {
    if (!/annual leave|holiday/i.test(clause.body)) return null;
    const sentence = sentenceContaining(clause.body, /annual leave|holiday entitlement|holiday/i);
    if (/sick/i.test(sentence)) return null;

    const weeks = readQuantity(sentence, /weeks?/);
    if (weeks !== null && weeks >= STATUTORY_LEAVE_WEEKS) return null;

    const days = readQuantity(sentence, /(?:working\s+)?days?/);
    if (days === null || days >= STATUTORY_LEAVE_CAP) return null;

    const instrument = isNorthernIreland(context) ? LEAVE_INSTRUMENT.ni : LEAVE_INSTRUMENT.gb;

    if (context.daysPerWeek === null) {
      return {
        affectedText: sentence,
        findingType: "needs_information",
        missingInformation: ["The number of days the employee works each week."],
        explanation: `The clause gives ${days} days of annual leave. Under ${instrument} the minimum is 5.6 weeks, capped at 28 days, so whether ${days} days is enough depends on how many days a week the employee works — which the contract does not state.`,
      };
    }

    const required = Math.min(
      STATUTORY_LEAVE_CAP,
      Math.round(STATUTORY_LEAVE_WEEKS * context.daysPerWeek * 10) / 10,
    );
    if (days >= required) return null;

    const inAddition =
      /(in addition to|plus|on top of|as well as)\s+(?:the\s+)?(?:usual\s+|eight\s+|normal\s+)?(?:public|bank)/i.test(
        sentence,
      );
    if (inAddition) {
      return {
        affectedText: sentence,
        findingType: "needs_information",
        missingInformation: [
          "How many public or bank holidays the employer gives as paid leave on top of the stated days.",
        ],
        explanation: `The clause gives ${days} days plus public or bank holidays. For a ${context.daysPerWeek}-day week the minimum under ${instrument} is ${required} days, and paid bank holidays count towards it, so the total depends on how many bank holidays are paid.`,
      };
    }

    const inclusive = /(inclusive of|including|includes)\s+(?:all\s+)?(?:public|bank)/i.test(
      sentence,
    );
    return {
      affectedText: sentence,
      findingType: "discrepancy",
      explanation: `The clause gives ${days} days of paid annual leave${
        inclusive ? " including public and bank holidays" : ""
      }. For a worker on a ${context.daysPerWeek}-day week, ${instrument} require at least 5.6 weeks — ${required} days — and bank holidays count towards that figure rather than on top of it. The written entitlement is ${
        Math.round((required - days) * 10) / 10
      } days below the statutory minimum.`,
    };
  },
  remediate: (clause, context, finding) => {
    const instrument = isNorthernIreland(context) ? LEAVE_INSTRUMENT.ni : LEAVE_INSTRUMENT.gb;
    const days = Math.min(
      STATUTORY_LEAVE_CAP,
      Math.round(STATUTORY_LEAVE_WEEKS * (context.daysPerWeek ?? 5) * 10) / 10,
    );
    const replacement = `The Employee is entitled to ${days} days' paid annual leave in each holiday year, inclusive of public and bank holidays, being not less than the 5.6 weeks' leave required by ${instrument}.`;
    return {
      proposedClause: clause.body.replace(finding.affectedText, replacement),
      recommendedChange: `Raise the stated entitlement to ${days} days inclusive of public and bank holidays, and tie it to the statutory minimum.`,
      reasoning: `For a ${context.daysPerWeek ?? 5}-day week, 5.6 weeks is ${days} days. Keeping bank holidays inside the figure preserves the clause's existing structure.`,
      assumptions: [
        `The employee works ${context.daysPerWeek ?? 5} days a week, as stated in the contract.`,
        "The holiday year and booking rules elsewhere in the clause are unchanged.",
      ],
      confidence: 0.9,
    };
  },
};

/* ------------------------------------------------------- minimum notice --- */

const NOTICE_KEY = "gb.era.minimum-notice";

interface ParsedNotice {
  weeks: number;
  text: string;
}

/** Reads the first "N days'/weeks'/months' notice" phrase as a number of weeks (a month counts as 4). */
export function parseNotice(sentence: string): ParsedNotice | null {
  const match =
    /\b([a-z]+|\d+)(?:\s*\((\d+)\))?\s+(calendar\s+|working\s+)?(day|week|month)s?['’]?s?\s+(?:prior\s+)?(?:written\s+)?notice/i.exec(
      sentence,
    );
  if (!match) return null;
  const raw = match[2] ?? match[1] ?? "";
  const value = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw.toLowerCase()];
  if (value === undefined) return null;

  const unit = (match[4] ?? "").toLowerCase();
  const working = Boolean(match[3]?.toLowerCase().startsWith("working"));
  const weeks =
    unit === "month" ? value * 4 : unit === "week" ? value : working ? value / 5 : value / 7;
  return { weeks, text: match[0] };
}

/** "11.1 The Employee must give …" — a sentence that only binds the employee. */
const EMPLOYEE_NOTICE_ONLY =
  /^\W*(?:\d+(?:\.\d+)*\s+)?the employee (?:must|shall|will|is required to|agrees to) give\b/i;

function statutoryWeeks(years: number): number {
  if (years < 2) return 1;
  return Math.min(years, 12);
}

const minimumNotice: RegulationRule = {
  key: NOTICE_KEY,
  countryCode: "GB",
  topic: "Statutory minimum notice",
  severity: "high",
  clauseCategories: ["notice_period", "termination"],
  contractImpact: "clause_change",
  jurisdictions: ["GB"],
  jurisdictionLevel: "national",
  verificationStatus: "verified",
  lastVerified: VERIFIED_ON,
  version: "1",
  requirements: [
    "After one month's continuous employment, an employer must give at least one week's notice if the employee has less than two years' continuous employment.",
    "From two years, at least one week's notice for each complete year of continuous employment, up to twelve weeks at twelve years or more.",
    "Where the contract and the statute differ, the longer period applies; a shorter contractual period cannot be relied on.",
    "The right of either party to terminate without notice because of the other party's conduct is unaffected.",
  ],
  applicabilityConditions: [
    "The minimum depends on the employee's length of continuous employment, taken from the recorded start date.",
  ],
  appliesTo: (context) =>
    context.countryCode === "GB" &&
    context.subdivisionCode !== null &&
    context.employmentType !== "contractor",
  evaluate: (clause, context) => {
    if (!/notice/i.test(clause.body)) return null;
    const instrument = isNorthernIreland(context) ? NOTICE_INSTRUMENT.ni : NOTICE_INSTRUMENT.gb;
    // Every sentence about notice is checked, not just the first: a clause
    // often states the employee's notice before the employer's.
    const sentences = clause.body
      .split(/(?<=[.;])\s+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => /\bnotice\b/i.test(sentence));

    const summary = sentences.find(
      (sentence) => /without (?:any )?notice/i.test(sentence) && !/conduct/i.test(sentence),
    );
    if (summary) {
      return {
        affectedText: summary,
        findingType: "discrepancy",
        explanation: `The clause allows termination without notice for reasons other than conduct. ${instrument} require at least one week's notice once the employee has one month's continuous employment; only termination for the other party's conduct is excepted.`,
      };
    }

    // The statutory floor tested here is the employer's; a sentence that only
    // sets the employee's own notice is a different (one-week) minimum.
    const employerSide = sentences
      .filter((sentence) => !EMPLOYEE_NOTICE_ONLY.test(sentence))
      .map((sentence) => ({ sentence, notice: parseNotice(sentence) }))
      .filter(
        (entry): entry is { sentence: string; notice: ParsedNotice } => entry.notice !== null,
      );
    if (employerSide.length === 0) return null;
    const shortest = employerSide.reduce((min, entry) =>
      entry.notice.weeks < min.notice.weeks ? entry : min,
    );
    const { sentence, notice } = shortest;

    if (notice.weeks < 1) {
      return {
        affectedText: sentence,
        findingType: "discrepancy",
        explanation: `The clause provides "${notice.text}". Once the employee has one month's continuous employment, ${instrument} require at least one week's notice from the employer, so the contractual period is below the statutory minimum and cannot be relied on.`,
      };
    }

    const start = parseDate(context.startDate);
    if (!start) {
      if (notice.weeks >= 12) return null;
      return {
        affectedText: sentence,
        findingType: "needs_information",
        missingInformation: ["The employee's start date (continuous employment)."],
        explanation: `The clause provides "${notice.text}". The statutory minimum under ${instrument} rises with length of service, so whether this is enough cannot be decided without the start date.`,
      };
    }

    const years = completedYears(start);
    const required = statutoryWeeks(years);
    if (notice.weeks >= required) return null;

    return {
      affectedText: sentence,
      findingType: "discrepancy",
      explanation: `The clause provides "${notice.text}". With ${years} complete year${
        years === 1 ? "" : "s"
      } of continuous employment, ${instrument} require at least ${required} week${
        required === 1 ? "" : "s"
      }' notice from the employer, which is longer than the contractual period.`,
    };
  },
  remediate: (clause, context, finding) => {
    const instrument = isNorthernIreland(context) ? NOTICE_INSTRUMENT.ni : NOTICE_INSTRUMENT.gb;
    const start = parseDate(context.startDate);
    const required = start ? statutoryWeeks(completedYears(start)) : 1;
    const replacement = `After the first month of employment, the Company shall give the Employee not less than ${required} week${
      required === 1 ? "" : "s"
    }' written notice, or such longer notice as the Employee is entitled to under ${instrument}, and the Employee shall give the Company not less than one week's written notice. Nothing in this clause affects either party's right to terminate without notice in response to the other party's conduct.`;
    return {
      proposedClause: clause.body.replace(finding.affectedText, replacement),
      recommendedChange:
        "Raise the employer's notice to the statutory minimum and add a statutory-floor catch-all so it keeps pace with length of service.",
      reasoning:
        "The statutory minimum grows with each complete year of service, so a fixed short period falls behind it; the catch-all keeps the clause accurate without further amendment.",
      assumptions: [
        "The employee's start date on record reflects their continuous employment.",
        "The employee's own notice obligation can be set at the statutory one week.",
      ],
      confidence: 0.88,
    };
  },
};

/* ------------------------------------------------- provision records --- */

const GB_SCOPE = [...GREAT_BRITAIN];

const baselines: BaselineProvision[] = [
  {
    externalId: "baseline:gb.wtr-1998.regs-13-13a",
    ruleKey: ANNUAL_LEAVE_KEY,
    topic: "Statutory annual leave",
    title: "Minimum paid annual leave — Great Britain",
    description:
      "Workers are entitled to 5.6 weeks' paid annual leave a year, capped at 28 days. Bank holidays may be counted towards it.",
    provision: "Working Time Regulations 1998 (SI 1998/1833), regulations 13 and 13A",
    sourceUrl: "https://www.legislation.gov.uk/uksi/1998/1833/regulation/13A",
    jurisdictionLevel: "national",
    subdivisionScope: GB_SCOPE,
    severity: "high",
    requirements: annualLeave.requirements,
    effectiveDate: null,
    lastVerified: VERIFIED_ON,
  },
  {
    externalId: "baseline:gb-nir.wtr-ni-2016.regs-15-16",
    ruleKey: ANNUAL_LEAVE_KEY,
    topic: "Statutory annual leave",
    title: "Minimum paid annual leave — Northern Ireland",
    description:
      "Workers in Northern Ireland are entitled to 5.6 weeks' paid annual leave a year, capped at 28 days.",
    provision:
      "Working Time Regulations (Northern Ireland) 2016 (SR 2016/49), regulations 15 and 16",
    sourceUrl: "https://www.legislation.gov.uk/nisr/2016/49/regulation/16",
    jurisdictionLevel: "nation",
    subdivisionScope: ["GB-NIR"],
    severity: "high",
    requirements: annualLeave.requirements,
    effectiveDate: null,
    lastVerified: VERIFIED_ON,
  },
  {
    externalId: "baseline:gb.era-1996.s86",
    ruleKey: NOTICE_KEY,
    topic: "Statutory minimum notice",
    title: "Minimum notice of termination — Great Britain",
    description:
      "After one month's continuous employment the employer must give at least one week's notice, rising to one week per complete year from two years and twelve weeks from twelve years.",
    provision: "Employment Rights Act 1996, section 86",
    sourceUrl: "https://www.legislation.gov.uk/ukpga/1996/18/section/86",
    jurisdictionLevel: "national",
    subdivisionScope: GB_SCOPE,
    severity: "high",
    requirements: minimumNotice.requirements,
    effectiveDate: null,
    lastVerified: VERIFIED_ON,
  },
  {
    externalId: "baseline:gb-nir.er-ni-o-1996.art118",
    ruleKey: NOTICE_KEY,
    topic: "Statutory minimum notice",
    title: "Minimum notice of termination — Northern Ireland",
    description:
      "After one month's continuous employment the employer must give at least one week's notice, rising to one week per complete year from two years and twelve weeks from twelve years.",
    provision: "Employment Rights (Northern Ireland) Order 1996 (SI 1996/1919), Article 118",
    sourceUrl: "https://www.legislation.gov.uk/nisi/1996/1919/article/118",
    jurisdictionLevel: "nation",
    subdivisionScope: ["GB-NIR"],
    severity: "high",
    requirements: minimumNotice.requirements,
    effectiveDate: null,
    lastVerified: VERIFIED_ON,
  },
];

export const unitedKingdomPack: JurisdictionPack = {
  countryCode: "GB",
  name: "United Kingdom",
  rulePackVersion: "gb-2026.10",
  rules: [annualLeave, minimumNotice],
  coverageNotes: [
    "Great Britain (England, Wales, Scotland) and Northern Ireland are assessed against their own instruments.",
    "Two verified rules are active: statutory annual leave and statutory minimum notice.",
    "Wage rates, sick pay, family leave and written-particulars rules are registered but not yet verified, so contracts are not assessed against them.",
  ],
  pendingTopics: [
    {
      key: "gb.nmw.rates",
      topic: "National Minimum Wage and National Living Wage rates",
      jurisdictions: ["GB"],
      reason: "Rates change each year; the current figures have not been verified for this pack.",
    },
    {
      key: "gb.ssp",
      topic: "Statutory Sick Pay",
      jurisdictions: ["GB"],
      reason: "Rate and qualifying conditions not yet verified.",
    },
    {
      key: "gb.written-particulars",
      topic: "Written statement of employment particulars",
      jurisdictions: ["GB"],
      reason:
        "Required content under ERA 1996 s.1 and the NI equivalent not yet encoded or verified.",
    },
    {
      key: "gb.family-leave",
      topic: "Maternity, paternity and shared parental leave",
      jurisdictions: ["GB"],
      reason: "Entitlements and notice rules not yet verified.",
    },
  ],
  sources: [
    {
      key: "gb-legislation",
      sourceName: "legislation.gov.uk",
      sourceUrl: "https://www.legislation.gov.uk/",
      sourceType: "legislature",
      authorityType: "legislature",
      jurisdictionLevel: "national",
      legalCategories: ["leave", "notice_period", "working_hours", "termination"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "access_restricted",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "Official UK legislation database (The National Archives). Automated requests receive a web-application-firewall challenge, so changes are reviewed manually rather than scraped.",
      entries: [],
      baselines,
    },
    {
      key: "gb-govuk-guidance",
      sourceName: "GOV.UK employment guidance",
      sourceUrl: "https://www.gov.uk/browse/employing-people",
      sourceType: "government_guidance",
      authorityType: "government_guidance",
      jurisdictionLevel: "national",
      legalCategories: ["leave", "compensation", "notice_period", "termination"],
      connector: "govuk_content_api",
      retrievalMethod: "api",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "GOV.UK Content API (no key). One request per watched page per check; a page's public_updated_at is compared with the stored snapshot.",
      config: {
        paths: [
          "/holiday-entitlement-rights",
          "/national-minimum-wage-rates",
          "/statutory-sick-pay",
          "/employment-contracts-and-conditions",
          "/dismiss-staff",
          "/maternity-pay-leave",
        ],
      },
      entries: [],
    },
    {
      key: "gb-acas",
      sourceName: "Acas",
      sourceUrl: "https://www.acas.org.uk/",
      sourceType: "statutory_body",
      authorityType: "statutory_body",
      jurisdictionLevel: "national",
      subdivisionCode: undefined,
      legalCategories: ["notice_period", "termination", "employee_rights"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes:
        "Advice and codes of practice for Great Britain. No public API; reviewed manually.",
      entries: [],
    },
    {
      key: "gb-hmrc",
      sourceName: "HM Revenue & Customs",
      sourceUrl: "https://www.gov.uk/government/organisations/hm-revenue-customs",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "national",
      legalCategories: ["compensation", "benefits"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Enforces minimum wage and statutory payments. Reviewed manually.",
      entries: [],
    },
    {
      key: "gb-hse",
      sourceName: "Health and Safety Executive",
      sourceUrl: "https://www.hse.gov.uk/",
      sourceType: "regulator",
      authorityType: "regulator",
      jurisdictionLevel: "national",
      legalCategories: ["working_hours"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Working time limits enforcement in Great Britain. Reviewed manually.",
      entries: [],
    },
    {
      key: "gb-nidirect",
      sourceName: "nidirect — Employment rights",
      sourceUrl: "https://www.nidirect.gov.uk/information-and-services/employment",
      sourceType: "government_guidance",
      authorityType: "government_guidance",
      jurisdictionLevel: "nation",
      subdivisionCode: "GB-NIR",
      legalCategories: ["leave", "notice_period", "termination"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      accessNotes: "Northern Ireland government guidance. No public API; reviewed manually.",
      entries: [],
    },
  ],
};
