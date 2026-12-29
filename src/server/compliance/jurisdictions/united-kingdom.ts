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

/*
 * Reading the entitlement out of a holiday clause.
 *
 * A holiday clause says several things about holiday, and usually only one of
 * them is the entitlement:
 *
 *   7.1 The holiday year runs from 1 January to 31 December.            no figure
 *   7.2 Holiday must be requested not less than fourteen days in advance. process
 *   7.3 The Employee is entitled to twenty (20) days in each holiday year. entitlement
 *
 * Stopping at the first sentence that mentions holiday misses 7.3; taking the
 * first sentence with a number of days reports 7.2's booking notice as the
 * entitlement — a confident, wrong finding. So every sentence is considered,
 * and a figure is only read from one that states an entitlement, tried in this
 * order:
 *
 *   1. Entitlement wording — "is entitled to", "entitlement is", "shall
 *      receive" — read from that phrase up to the next comma or conjunction.
 *   2. A figure written against the leave itself — "25 days' holiday",
 *      "Holiday entitlement: 20 days" (schedule rows).
 *   3. Failing both, a plain statement of a figure — "Paid holiday for each
 *      holiday year is twenty (20) days" — provided it is not phrased as an
 *      obligation or permission ("must", "may"), which is how process reads.
 *
 * Whatever the tier, nothing is read from wording about booking, carrying over,
 * capping, paying or closing (PROCEDURE), about another kind of leave
 * (OTHER_LEAVE), or about extra days for service (INCREMENT); working patterns
 * and accrual rates ("four (4) days per week", "1.67 days per month") are
 * removed before any figure is read. When nothing qualifies, the rule says it
 * could not read the entitlement instead of guessing or staying silent.
 */

const UNIT_WORDS = "one|two|three|four|five|six|seven|eight|nine";
const LEAVE_NUMBER_WORDS: Record<string, number> = {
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
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
};

/** A figure: "20", "5.6", "twenty", "twenty-eight", "twenty (20)", "20 (twenty)". */
const AMOUNT = String.raw`\b(\d+(?:\.\d+)?|(?:twenty|thirty|forty)(?:[\s-](?:${UNIT_WORDS}))?|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|${UNIT_WORDS})\b(?:\s*\(([^)]{1,20})\))?`;
const DAYS = String.raw`(?:working\s+|calendar\s+)?days?\b`;
const WEEKS = String.raw`weeks?\b`;

/** Working patterns and accrual rates, which are never an annual entitlement. */
const RATE = new RegExp(
  String.raw`${AMOUNT}\s*(?:${DAYS}|${WEEKS})\s+(?:per|a|an|each|every|in\s+(?:each|every|any))\s+(?:complete(?:d)?\s+|calendar\s+)?(?:week|month|quarter|fortnight)\b|\b[\w()]+[\s-]day\s+(?:working\s+)?week\b`,
  "gi",
);

const LEAVE_NOUN = /\b(?:annual\s+leave|holidays?|vacation)\b/i;

/** Entitlement wording: what the employee is given, not how it is used. */
const ENTITLEMENT_WORDING =
  /\b(?:entitle(?:d|ment)|(?:shall|will)\s+(?:receive|have|be\s+(?:given|granted|allowed))|(?:is|are)\s+(?:given|granted|allowed)|receives?|may\s+take)\b/i;

/** How holiday is booked, carried over, capped, paid or forfeited — process, not entitlement. */
const PROCEDURE =
  /\b(?:request\w*|book\w*|appl(?:y|ies|ied|ication)|approv\w*|authori[sz]\w*|advance|notice|notif\w*|carr(?:y|ies|ied)|carry-over|roll\w*\s+over|forfeit\w*|lieu|deduct\w*|consecutiv\w*|at\s+(?:any\s+one|a|one)\s+time|(?:no|not)\s+more\s+than|maximum|clos(?:e|es|ed|ure)|shut\s*-?\s*down|reserv\w*|calculat\w*|average|reference\s+period|pay|payment)\b/i;

/** Other kinds of leave a holiday clause often covers too. */
const OTHER_LEAVE =
  /\b(?:sick\w*|ill|illness|incapacity|injur\w*|medical|compassionate|bereavement|dependants?|emergenc\w*|maternity|paternity|parental|adoption|jury|study|training|unpaid|time\s+off)\b/i;

/** Extra days on top of the base entitlement, e.g. for length of service. */
const INCREMENT =
  /\b(?:additional|extra|further)\b|\byears?\s+of\s+(?:continuous\s+)?service\b|\blong[\s-]service\b/i;

/** Where an entitlement phrase ends: the next comma, semicolon or joining word. */
const PHRASE_END = /[,;]|\s(?:and|but|which|provided|save|except|subject|unless)\b/i;

/** Obligation or permission — the voice of process, used to rule out tier 3. */
const MODAL = /\b(?:must|may|should|can|cannot|need|needs)\b/i;

/** A figure written against the leave: "twenty (20) days' paid annual leave", "Holiday: 20 days". */
const FIGURE_BEFORE_LEAVE = new RegExp(
  String.raw`${AMOUNT}\s*(?:${DAYS}|${WEEKS})['’]?\s+(?:of\s+)?(?:paid\s+)?(?:annual\s+)?(?:leave|holidays?|vacation)\b`,
  "i",
);
const LEAVE_THEN_FIGURE = new RegExp(
  String.raw`\b(?:annual\s+leave|holidays?|vacation)(?:\s+entitlement)?\s*[:–-]\s*${AMOUNT}\s*(?:${DAYS}|${WEEKS})`,
  "i",
);

/** Headings of clauses about some other leave that mention holiday only in passing. */
const OTHER_LEAVE_HEADING =
  /sick|\bill\b|illness|maternity|paternity|parental|adoption|family|compassionate|bereavement|dependant/i;

/**
 * Splits a clause into sentences the way the other packs do, and also at a line
 * that starts a numbered sub-clause, a lettered item or a "Label:" row, so
 * schedule rows without full stops are read one at a time. A wrapped line is
 * not split, so "… in addition to" on the next line still belongs to its sentence.
 */
function leaveSentences(body: string): string[] {
  return body
    .split(/(?<=[.;])\s+|\n(?=\s*(?:\d+(?:\.\d+)+\.?\s|\(?[a-z]\)\s|[A-Z][A-Za-z ]{1,40}:\s))/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function toNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const [tens, ones] = text.split(/[\s-]+/);
  const base = tens ? LEAVE_NUMBER_WORDS[tens] : undefined;
  if (base === undefined) return null;
  if (!ones) return base;
  const unit = LEAVE_NUMBER_WORDS[ones];
  return unit === undefined ? null : base + unit;
}

/** Reads "twenty (20) days", "28 days'" or "5.6 weeks" from text with rates already removed. */
function readAmount(text: string, unit: "day" | "week"): number | null {
  const match = new RegExp(`${AMOUNT}\\s*${unit === "day" ? DAYS : WEEKS}`, "i").exec(text);
  if (!match) return null;
  // Digits in brackets win: "twenty (20)" is read from the 20.
  return toNumber(match[2]) ?? toNumber(match[1]);
}

const withoutRates = (text: string) => text.replace(RATE, " ");
const hasFigure = (text: string) =>
  readAmount(text, "week") !== null || readAmount(text, "day") !== null;
const isProcessOrOtherLeave = (text: string) =>
  PROCEDURE.test(text) || OTHER_LEAVE.test(text) || INCREMENT.test(text);

interface Entitlement {
  /** The whole sentence, quoted as the affected text. */
  sentence: string;
  /** The words the figure is read from. */
  figure: string;
}

/** Tier 1: the phrase that follows entitlement wording, if it carries a figure. */
function entitlementPhrase(sentence: string): string | null {
  const text = withoutRates(sentence);
  const wording = ENTITLEMENT_WORDING.exec(text);
  if (!wording) return null;
  const rest = text.slice(wording.index);
  const end = rest.slice(wording[0].length).search(PHRASE_END);
  const phrase = end === -1 ? rest : rest.slice(0, wording[0].length + end);
  if (isProcessOrOtherLeave(phrase) || !hasFigure(phrase)) return null;
  return phrase;
}

/** The sentence in a clause that states the annual leave entitlement, if one can be read. */
function findEntitlement(body: string): Entitlement | null {
  const candidates = leaveSentences(body).filter((sentence) => LEAVE_NOUN.test(sentence));

  for (const sentence of candidates) {
    const phrase = entitlementPhrase(sentence);
    if (phrase) return { sentence, figure: phrase };
  }

  for (const sentence of candidates) {
    if (isProcessOrOtherLeave(sentence)) continue;
    const text = withoutRates(sentence);
    const match = FIGURE_BEFORE_LEAVE.exec(text) ?? LEAVE_THEN_FIGURE.exec(text);
    if (match) return { sentence, figure: match[0] };
  }

  for (const sentence of candidates) {
    if (isProcessOrOtherLeave(sentence) || MODAL.test(sentence)) continue;
    const text = withoutRates(sentence);
    if (hasFigure(text)) return { sentence, figure: text };
  }

  return null;
}

/**
 * Whether a clause is the one about annual leave, as opposed to a sickness or
 * family-leave clause that mentions holiday in passing. Only then does an
 * unreadable entitlement become a finding.
 */
function isAnnualLeaveClause(clause: { heading: string; body: string }): boolean {
  // "Holidays and family leave" is still the holiday clause.
  if (/holiday|annual leave|vacation/i.test(clause.heading)) return true;
  if (OTHER_LEAVE_HEADING.test(clause.heading)) return false;
  return (
    /\bleave\b/i.test(clause.heading) ||
    /annual leave|holiday (?:entitlement|year)|paid holiday/i.test(clause.body)
  );
}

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
  version: "2",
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
    const instrument = isNorthernIreland(context) ? LEAVE_INSTRUMENT.ni : LEAVE_INSTRUMENT.gb;

    const entitlement = findEntitlement(clause.body);
    if (!entitlement) {
      // A missed entitlement must never read as compliant: say what is missing.
      if (!isAnnualLeaveClause(clause)) return null;
      const refersElsewhere =
        /schedule|appendix|annex|statement of (?:main )?(?:terms|particulars)|particulars/i.test(
          clause.body,
        );
      return {
        affectedText: clause.body.trim(),
        findingType: "needs_information",
        missingInformation: [
          "The employee's annual leave entitlement, as a number of days or weeks in each leave year.",
        ],
        explanation: `The clause deals with annual leave, but no entitlement could be read from it: none of its sentences states the number of days or weeks of paid leave the employee receives in each leave year${
          refersElsewhere
            ? " (it appears to refer to another part of the contract for the figure)"
            : ""
        }. Under ${instrument} the minimum is 5.6 weeks, capped at 28 days, so the entitlement needs to be confirmed against that figure.`,
      };
    }

    const { sentence, figure } = entitlement;

    // Weeks before days, as written: "5.6 weeks" or more is compliant on any pattern.
    const weeks = readAmount(figure, "week");
    if (weeks !== null && weeks >= STATUTORY_LEAVE_WEEKS) return null;

    const statedDays = readAmount(figure, "day");
    if (statedDays !== null && statedDays >= STATUTORY_LEAVE_CAP) return null;

    if (context.daysPerWeek === null) {
      const stated = statedDays !== null ? `${statedDays} days` : `${weeks} weeks`;
      return {
        affectedText: sentence,
        findingType: "needs_information",
        missingInformation: ["The number of days the employee works each week."],
        explanation: `The clause gives ${stated} of annual leave. Under ${instrument} the minimum is 5.6 weeks, capped at 28 days, so whether ${stated} is enough depends on how many days a week the employee works — which the contract does not state.`,
      };
    }

    // A figure given only in weeks is converted at the employee's own pattern.
    const days = statedDays ?? Math.round((weeks as number) * context.daysPerWeek * 10) / 10;
    const stated =
      statedDays !== null
        ? `${days} days`
        : `${weeks} weeks (${days} days on a ${context.daysPerWeek}-day week)`;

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
        explanation: `The clause gives ${stated} plus public or bank holidays. For a ${context.daysPerWeek}-day week the minimum under ${instrument} is ${required} days, and paid bank holidays count towards it, so the total depends on how many bank holidays are paid.`,
      };
    }

    const inclusive = /(inclusive of|including|includes)\s+(?:all\s+)?(?:public|bank)/i.test(
      sentence,
    );
    return {
      affectedText: sentence,
      findingType: "discrepancy",
      explanation: `The clause gives ${stated} of paid annual leave${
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
        explanation: `The clause allows termination without notice for reasons other than conduct. ${instrument.charAt(0).toUpperCase()}${instrument.slice(1)} requires at least one week's notice once the employee has one month's continuous employment; only termination for the other party's conduct is excepted.`,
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
        explanation: `The clause provides "${notice.text}". Once the employee has one month's continuous employment, ${instrument} requires at least one week's notice from the employer, so the contractual period is below the statutory minimum and cannot be relied on.`,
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
      } of continuous employment, ${instrument} requires at least ${required} week${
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
