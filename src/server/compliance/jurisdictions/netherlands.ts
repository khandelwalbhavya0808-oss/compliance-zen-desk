/**
 * Netherlands rule pack.
 *
 * Probation limits under BW 7:652 are absolute: a clause that exceeds the
 * permitted length is void in full rather than read down, so an over-long
 * probation removes the protection the employer believed it had.
 */
import {
  readQuantity,
  sentenceContaining,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";
import { netherlandsOfficialSources } from "./european-registries";

const MAX_MONTHS_SHORT_TERM = 1;

const probationLimit: RegulationRule = {
  key: "nl.bw7-652.probation-limit",
  countryCode: "NL",
  topic: "Probation periods",
  severity: "medium",
  clauseCategories: ["probation"],
  contractImpact: "clause_change",
  requirements: [
    "Fixed-term contracts of less than two years may carry a probationary period of at most one month.",
    "A probationary clause exceeding the permitted length is void in its entirety, not shortened to the maximum.",
    "A shorter or absent probationary period remains permitted.",
  ],
  appliesTo: (context) =>
    context.countryCode === "NL" &&
    context.employmentType === "fixed_term" &&
    (context.termMonths ?? 0) > 0 &&
    (context.termMonths ?? 0) < 24,
  evaluate: (clause) => {
    const months = readQuantity(clause.body, /months?\b/);
    if (months === null || months <= MAX_MONTHS_SHORT_TERM) return null;
    return {
      affectedText: sentenceContaining(clause.body, /probation|proeftijd/i),
      explanation: `The contract term is under two years, so the maximum permitted probationary period becomes one month. The clause states ${months} months, and an over-long probationary clause is void in full under the amended article — the employer would have no probationary period at all.`,
    };
  },
  remediate: (clause, _context, finding) => ({
    proposedClause: clause.body.replace(
      finding.affectedText,
      "The first one (1) month of employment constitutes a probationary period during which either party may terminate this agreement with immediate effect.",
    ),
    recommendedChange:
      "Reduce the probationary period to one month so the clause remains valid instead of falling away entirely.",
    reasoning:
      "Because the sanction is nullity rather than reduction, shortening the clause is the only route that preserves a probationary period. One month is the maximum the amended article permits for this contract length.",
    assumptions: [
      "The contract term stays below two years; a renewal beyond that would permit a longer probation.",
      "The employee has not previously held a materially similar role with the same employer.",
    ],
    confidence: 0.92,
  }),
};

export const netherlandsPack: JurisdictionPack = {
  countryCode: "NL",
  name: "Netherlands",
  rulePackVersion: "nl-2026.08",
  rules: [probationLimit],
  sources: [
    ...netherlandsOfficialSources,
    {
      key: "nl-staatsblad",
      sourceName: "Staatsblad van het Koninkrijk der Nederlanden",
      sourceUrl: "https://zoek.officielebekendmakingen.nl/staatsblad",
      sourceType: "official_gazette",
      connector: "static_feed",
      language: "nl",
      accessNotes:
        "Bundled sample feed for the demonstration workflow. Its entries are illustrative and were not retrieved from this site; the official sources for this country are registered separately.",
      entries: [
        {
          externalId: "stb-2026-bw7-652",
          ruleKey: "nl.bw7-652.probation-limit",
          topic: "Probation periods",
          title: "Probation periods tightened for shorter fixed-term contracts",
          description:
            "Fixed-term contracts of less than two years may carry a probationary period of at most one month. A longer probationary clause becomes void in its entirety rather than being reduced.",
          sourceReference: "Burgerlijk Wetboek Boek 7, art. 652 amendment",
          severity: "medium",
          requirements: probationLimit.requirements,
          publishedDaysAgo: 38,
          effectiveInDays: 113,
        },
      ],
    },
  ],
};
