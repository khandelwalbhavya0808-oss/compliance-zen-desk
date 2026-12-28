/**
 * Ireland rule pack.
 *
 * The statutory sick-leave entitlement is a floor: a contract quoting the old
 * figure understates what the employee is owed from the commencement date.
 */
import { type JurisdictionPack, type RegulationRule } from "../rules";
import { irelandOfficialSources } from "./european-registries";

const REQUIRED_DAYS = 7;

/*
 * Reading the statutory sick leave entitlement out of a clause.
 *
 * A sickness clause usually states several numbers of days, and only one of
 * them is the entitlement:
 *
 *   Sick leave must be notified within 2 days of the first absence.      process
 *   A medical certificate is needed for absences of more than 3 days.    process
 *   The Employee will receive sick pay for 5 days in each calendar year. entitlement
 *
 * and a leave clause may put annual leave and sick leave in one sentence:
 *
 *   The Employee is entitled to 21 days' annual leave and 3 days of statutory sick pay.
 *
 * Taking the first "N days" in the clause reads the notification period or the
 * annual leave as the sick pay — a wrong finding in the first case, a missed
 * breach in the second. So each sentence is cut into phrases at commas,
 * semicolons and joining words, and a figure is only read from a phrase that
 * is about sick leave, tried in this order:
 *
 *   1. A figure written against sick leave or sick pay — "five (5) days of
 *      statutory sick pay", "3 sick days".
 *   2. Sick leave or sick pay followed by its figure — "sick pay for 7 days",
 *      "Sick leave entitlement: 5 days".
 *   3. Entitlement wording with a figure — "is entitled to five (5) days" —
 *      in a sentence that is about sick leave.
 *
 * Whatever the tier, nothing is read from a phrase about notifying,
 * certifying, waiting or returning (PROCEDURE), about another kind of leave
 * (OTHER_LEAVE), or about a discretionary or additional company scheme on top
 * of the statutory entitlement (TOP_UP). Working patterns ("five days per
 * week") are removed first. When a sickness clause states no figure and does
 * not defer to the statutory entitlement, the rule says it could not read one
 * instead of staying silent.
 */

const SICK_NUMBER_WORDS: Record<string, number> = {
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
  twenty: 20,
  thirty: 30,
};

/** A figure: "5", "five", "five (5)", "5 (five)". Digits in brackets win. */
const AMOUNT = String.raw`\b(\d+(?:\.\d+)?|${Object.keys(SICK_NUMBER_WORDS).join("|")})\b(?:\s*\(([^)]{1,20})\))?`;
const DAYS = String.raw`(?:working\s+|calendar\s+|paid\s+)?days?\b['’]?`;

const SICK_NOUN = /\bsick(?:ness)?\b/i;

/** Working patterns, which are never a sick leave entitlement. */
const WORKING_PATTERN = new RegExp(
  String.raw`${AMOUNT}\s*${DAYS}\s+(?:per|a|an|each|every)\s+week\b|\b[\w()]+[\s-]day\s+(?:working\s+)?week\b`,
  "gi",
);

/** How sickness is reported, evidenced or paid out over time — process, not entitlement. */
const PROCEDURE =
  /\b(?:notif\w*|inform\w*|report\w*|contact\w*|telephone|call|certif\w*|evidence|doctor|medical|within|waiting|after|first|more\s+than|exceed\w*|longer\s+than|consecutiv\w*|return\w*|absences?\s+of|in\s+advance|before|prior)\b/i;

/** Other kinds of leave a sickness clause often sits beside. */
const OTHER_LEAVE =
  /\b(?:annual\s+leave|holidays?|vacation|compassionate|bereavement|maternity|paternity|parental|adoption|carer'?s|force\s+majeure|jury|study|unpaid)\b/i;

/** A company scheme on top of the statutory entitlement, which is not the figure being checked. */
const TOP_UP =
  /\b(?:additional|extra|further|discretion\w*|enhanced|company\s+sick|occupational|full\s+(?:pay|salary)|half\s+(?:pay|salary))\b/i;

/** Wording that leaves the figure to the statute — compliant without a number. */
const DEFERS_TO_STATUTE =
  /\bstatutory\s+sick\b|\bsick\s+leave\s+act\b|\b(?:as|where)\s+(?:required|provided|prescribed)\s+by\s+(?:law|statute|legislation)\b|\bin\s+accordance\s+with\s+(?:the\s+)?(?:law|legislation|statute)\b|\bapplicable\s+(?:law|legislation)\b/i;

/** Entitlement wording: what the employee is given. */
const ENTITLEMENT_WORDING =
  /\b(?:entitle(?:d|ment)|(?:shall|will)\s+(?:receive|have|be\s+(?:paid|given|granted|allowed))|(?:is|are)\s+(?:paid|given|granted|allowed)|receives?)\b/i;

const FIGURE_BEFORE_SICK = new RegExp(
  String.raw`${AMOUNT}\s*${DAYS}\s*(?:of\s+)?(?:paid\s+)?(?:statutory\s+)?(?:casual\s+and\s+)?sick(?:ness)?(?:\s+(?:leave|pay|days?|absence))?\b`,
  "i",
);
const SICK_THEN_FIGURE = new RegExp(
  String.raw`\bsick(?:ness)?\s+(?:leave|pay|days?)(?:\s+entitlement)?\s*(?:[:–-]|of|for|is|are|shall\s+be|will\s+be|amounts?\s+to)\s*(?:up\s+to\s+)?(?:a\s+maximum\s+of\s+)?${AMOUNT}\s*${DAYS}`,
  "i",
);

/** Splits at sentence ends, and at a line that starts a numbered sub-clause or a "Label:" row. */
function sickSentences(body: string): string[] {
  return body
    .split(/(?<=[.;])\s+|\n(?=\s*(?:\d+(?:\.\d+)+\.?\s|\(?[a-z]\)\s|[A-Z][A-Za-z ]{1,40}:\s))/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** Cuts a sentence into phrases, so one sentence's annual leave is never read as its sick pay. */
function phrases(sentence: string): string[] {
  return sentence
    .split(/[,;]|\s(?:and|but|while|whereas|provided\s+that|save\s+that|except)\s/i)
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase.length > 0);
}

function toNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return SICK_NUMBER_WORDS[text] ?? null;
}

/** Reads the figure out of a match of AMOUNT; digits in brackets win ("five (5)" is read from the 5). */
function figureOf(match: RegExpExecArray | null): number | null {
  if (!match) return null;
  return toNumber(match[2]) ?? toNumber(match[1]);
}

const DAYS_FIGURE = new RegExp(`${AMOUNT}\\s*${DAYS}`, "i");

const isProcessOrOtherLeave = (text: string) =>
  PROCEDURE.test(text) || OTHER_LEAVE.test(text) || TOP_UP.test(text);

/** The three tiers described above, strongest first. */
const TIERS: ((phrase: string) => number | null)[] = [
  (phrase) => figureOf(FIGURE_BEFORE_SICK.exec(phrase)),
  (phrase) => figureOf(SICK_THEN_FIGURE.exec(phrase)),
  (phrase) => {
    const wording = ENTITLEMENT_WORDING.exec(phrase);
    return wording ? figureOf(DAYS_FIGURE.exec(phrase.slice(wording.index))) : null;
  },
];

type SickReading =
  /** The sentence stating the entitlement, quoted as the affected text, and its figure. */
  | { kind: "entitlement"; sentence: string; days: number }
  /**
   * No entitlement could be read, but a figure is written against sick leave in
   * a phrase that was set aside as process ("after 13 weeks' service the
   * Employee receives five days of sick pay"). Too uncertain to call either way.
   */
  | { kind: "ambiguous" }
  | { kind: "none" };

/** Reads the statutory sick leave entitlement stated in a clause. */
function readSickEntitlement(body: string): SickReading {
  const candidates = sickSentences(body)
    .filter((sentence) => SICK_NOUN.test(sentence))
    .map((sentence) => ({ sentence, phrases: phrases(sentence.replace(WORKING_PATTERN, " ")) }));

  for (const tier of TIERS) {
    for (const { sentence, phrases: all } of candidates) {
      for (const phrase of all) {
        if (isProcessOrOtherLeave(phrase)) continue;
        const days = tier(phrase);
        if (days !== null) return { kind: "entitlement", sentence, days };
      }
    }
  }

  // A top-up's figure is plainly not the statutory one, and another leave's
  // figure is not about sickness, so only process phrases can be ambiguous.
  const setAside = candidates.flatMap(({ phrases: all }) =>
    all.filter(
      (phrase) => PROCEDURE.test(phrase) && !OTHER_LEAVE.test(phrase) && !TOP_UP.test(phrase),
    ),
  );
  const figureAgainstSick = setAside.some(
    (phrase) => FIGURE_BEFORE_SICK.test(phrase) || SICK_THEN_FIGURE.test(phrase),
  );
  return figureAgainstSick ? { kind: "ambiguous" } : { kind: "none" };
}

const sickLeave: RegulationRule = {
  key: "ie.sick-leave.statutory-days",
  countryCode: "IE",
  topic: "Statutory sick leave",
  severity: "medium",
  clauseCategories: ["leave", "benefits"],
  contractImpact: "clause_change",
  requirements: [
    `Paid statutory sick leave increases to ${REQUIRED_DAYS} days per calendar year.`,
    "The daily cap is adjusted in line with the earnings threshold set by the commencement order.",
    "Contractual entitlements more generous than the statutory floor are unaffected.",
  ],
  appliesTo: (context) => context.countryCode === "IE" && context.employmentType !== "contractor",
  evaluate: (clause) => {
    if (!/sick/i.test(clause.body)) return null;

    const reading = readSickEntitlement(clause.body);
    if (reading.kind !== "entitlement") {
      // A sickness clause the rule cannot read must never pass as compliant —
      // unless it states no figure at all and leaves the entitlement to the
      // statute, which keeps it accurate.
      if (reading.kind === "none") {
        if (!/sick|illness|incapacity/i.test(clause.heading)) return null;
        if (DEFERS_TO_STATUTE.test(clause.body)) return null;
      }
      return {
        affectedText: clause.body.trim(),
        findingType: "needs_information",
        missingInformation: [
          "The number of days of paid statutory sick leave the employee is entitled to in each calendar year.",
        ],
        explanation: `The clause deals with sick leave, but no statutory sick leave entitlement could be read from it: ${
          reading.kind === "ambiguous"
            ? "the number of days it gives for sick leave is tied to a condition, such as notification, certification or service, so it cannot be read as the yearly entitlement with confidence"
            : "none of its sentences states the number of days of paid sick leave the employee receives in each calendar year, and it does not defer to the statutory entitlement"
        }. From the commencement date the statutory minimum is ${REQUIRED_DAYS} days, so the entitlement needs to be confirmed against that figure.`,
      };
    }

    const { sentence, days } = reading;
    if (days >= REQUIRED_DAYS) return null;
    return {
      affectedText: sentence,
      findingType: "discrepancy",
      explanation: `The clause states ${days} days of statutory sick pay. From the commencement date the statutory minimum is ${REQUIRED_DAYS} days, so the written entitlement would fall below the floor and could not be relied on.`,
    };
  },
  remediate: (clause, _context, finding) => ({
    proposedClause: clause.body.replace(
      finding.affectedText,
      `The Employee is entitled to seven (7) days of statutory sick pay in each calendar year, subject to certification, or such greater entitlement as the law requires from time to time.`,
    ),
    recommendedChange:
      "Raise the stated entitlement to seven days and add a statutory-floor catch-all so future increases do not require another contract amendment.",
    reasoning:
      "The increase is a statutory minimum rather than a ceiling. Adding the catch-all keeps the clause accurate through the next commencement order without a further review cycle.",
    assumptions: [
      "The Company does not offer a more generous contractual sick-pay scheme that already exceeds seven days.",
      "Certification requirements are unchanged by the commencement order.",
    ],
    confidence: 0.94,
  }),
};

export const irelandPack: JurisdictionPack = {
  countryCode: "IE",
  name: "Ireland",
  rulePackVersion: "ie-2026.08",
  rules: [sickLeave],
  sources: [
    ...irelandOfficialSources,
    {
      key: "ie-irishstatutebook",
      sourceName: "Irish Statute Book — Commencement Orders",
      sourceUrl: "https://www.irishstatutebook.ie/",
      sourceType: "official_gazette",
      connector: "static_feed",
      language: "en",
      accessNotes:
        "Bundled sample feed for the demonstration workflow. Its entries are illustrative and were not retrieved from this site; the official sources for this country are registered separately.",
      entries: [
        {
          externalId: "isb-2026-sick-leave-commencement",
          ruleKey: "ie.sick-leave.statutory-days",
          topic: "Statutory sick leave",
          title: "Statutory sick leave extended to seven days",
          description:
            "Paid statutory sick leave rises from five to seven days per calendar year, with the daily cap adjusted in line with the earnings threshold.",
          sourceReference: "Sick Leave Act 2022, Commencement Order 2026",
          severity: "medium",
          requirements: sickLeave.requirements,
          publishedDaysAgo: 36,
          effectiveInDays: 113,
        },
      ],
    },
  ],
};
