/**
 * Spain rule pack.
 *
 * Remote-work agreements under Ley 10/2021 must quantify the expense
 * reimbursement in the agreement itself; a cross-reference to an internal
 * policy the employer can change unilaterally is no longer sufficient.
 */
import {
  hasCurrencyAmount,
  mentions,
  sentenceContaining,
  type JurisdictionPack,
  type RegulationRule,
} from "../rules";
import { spainOfficialSources } from "./european-registries";

const remoteAllowance: RegulationRule = {
  key: "es.trabajo-distancia.allowance",
  countryCode: "ES",
  topic: "Remote work allowance",
  severity: "medium",
  clauseCategories: ["remote_work", "benefits", "compensation"],
  contractImpact: "clause_change",
  requirements: [
    "The remote-work agreement must state the reimbursable amount as a figure, not by reference to a policy.",
    "The agreement must record how often the amount is reviewed.",
    "The amount may not be reduced without the employee's written agreement.",
  ],
  appliesTo: (context) =>
    context.countryCode === "ES" &&
    /remote|distancia|hybrid|teletrabajo/i.test(
      `${context.contractType} ${context.employmentType}`,
    ),
  evaluate: (clause) => {
    // A stated figure is what the decree asks for; anything else is a gap.
    if (hasCurrencyAmount(clause.body)) return null;

    const defersToPolicy = mentions(clause.body, [
      "policy",
      "política",
      "as amended from time to time",
      "in accordance with the company",
    ]);

    return {
      affectedText: sentenceContaining(clause.body, /reimburs|expense|policy|allowance|remote/i),
      explanation: defersToPolicy
        ? "The clause defers the remote-work reimbursement to an internal policy the Company can change on its own and states no amount. The implementing decree requires a quantified allowance in the agreement itself and a written review cadence, so this wording is challengeable from the effective date."
        : "The clause covers remote work but never quantifies the expense reimbursement. The implementing decree requires a stated amount and a written review cadence in the agreement itself.",
    };
  },
  remediate: (clause, _context, finding) => ({
    proposedClause: clause.body.replace(
      finding.affectedText,
      "Where the Employee works remotely, the Company shall pay a remote-work allowance of EUR 55 per month covering connectivity and energy costs. The amount is reviewed annually with the Employee's legal representatives and may not be reduced without the Employee's written agreement.",
    ),
    recommendedChange:
      "Replace the reference to the Remote Work Policy with a stated monthly allowance, an annual review cadence and a no-unilateral-reduction commitment.",
    reasoning:
      "The decree requires the figure to sit in the agreement so it cannot move without the employee's consent. EUR 55 per month reflects the allowance already applied under the Company's existing policy, so the change records current practice rather than altering it.",
    assumptions: [
      "EUR 55 per month matches the allowance the Company already pays under its Remote Work Policy.",
      "Employee representatives are available for the annual review; if not, the review is conducted directly with the Employee.",
    ],
    confidence: 0.83,
  }),
};

export const spainPack: JurisdictionPack = {
  countryCode: "ES",
  name: "Spain",
  rulePackVersion: "es-2026.07",
  rules: [remoteAllowance],
  sources: [
    ...spainOfficialSources,
    {
      key: "es-boe",
      sourceName: "Boletín Oficial del Estado",
      sourceUrl: "https://www.boe.es/diario_boe/",
      sourceType: "official_gazette",
      connector: "static_feed",
      language: "es",
      accessNotes:
        "Bundled sample feed for the demonstration workflow. Its entries are illustrative and were not retrieved from this site; the official sources for this country are registered separately.",
      entries: [
        {
          externalId: "boe-2026-trabajo-distancia-decreto",
          ruleKey: "es.trabajo-distancia.allowance",
          topic: "Remote work allowance",
          title: "Remote work — expense reimbursement must be quantified",
          description:
            "Remote-work agreements must state the reimbursable amount as a figure and record the cadence at which it is reviewed. Referring to an internal policy is no longer sufficient.",
          sourceReference: "Ley 10/2021 de trabajo a distancia, implementing decree 2026",
          severity: "medium",
          requirements: remoteAllowance.requirements,
          publishedDaysAgo: 44,
          effectiveInDays: -9,
        },
      ],
    },
  ],
};
