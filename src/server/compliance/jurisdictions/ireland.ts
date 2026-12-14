/**
 * Ireland rule pack.
 *
 * The statutory sick-leave entitlement is a floor: a contract quoting the old
 * figure understates what the employee is owed from the commencement date.
 */
import {
  readQuantity,
  sentenceContaining,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";
import { irelandOfficialSources } from "./european-registries";

const REQUIRED_DAYS = 7;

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
    const days = readQuantity(clause.body, /days?\b/);
    if (days === null || days >= REQUIRED_DAYS) return null;
    return {
      affectedText: sentenceContaining(clause.body, /sick/i),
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
