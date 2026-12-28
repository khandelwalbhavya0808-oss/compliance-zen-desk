/**
 * France rule pack.
 *
 * Pay transparency is deliberately modelled as `process_only`. The system
 * records the change, shows who it covers and tracks the effective date, but
 * raises no contract issues, because none of the obligations sit in contract
 * wording. Not manufacturing work is as much a feature as finding it.
 */
import type { JurisdictionPack, RegulationRule } from "../rules";
import { franceOfficialSources } from "./european-registries";

const payTransparency: RegulationRule = {
  key: "fr.pay-transparency.reporting",
  countryCode: "FR",
  topic: "Pay transparency",
  severity: "low",
  clauseCategories: ["compensation"],
  contractImpact: "process_only",
  requirements: [
    "Employers with more than 100 staff publish pay bands per role family each year.",
    "Candidates must be told the applicable band before the first interview.",
    "Existing employment contracts require no wording change.",
  ],
  appliesTo: (context) => context.countryCode === "FR" && context.organizationHeadcount >= 100,
  evaluate: () => null,
  remediate: (clause) => ({
    proposedClause: clause.body,
    recommendedChange:
      "No contract change is required. Reporting and hiring processes are affected instead.",
    reasoning:
      "The directive transposition places duties on pay reporting and on the recruitment process, not on the individual employment contract.",
    assumptions: [],
    confidence: 0.9,
  }),
};

export const francePack: JurisdictionPack = {
  countryCode: "FR",
  name: "France",
  rulePackVersion: "fr-2026.06",
  rules: [payTransparency],
  sources: [
    ...franceOfficialSources,
    {
      key: "fr-legifrance",
      sourceName: "Légifrance — Journal Officiel",
      sourceUrl: "https://www.legifrance.gouv.fr/jorf/jo",
      sourceType: "official_gazette",
      connector: "static_feed",
      language: "fr",
      accessNotes:
        "Bundled sample feed for the demonstration workflow. Its entries are illustrative and were not retrieved from this site; the official sources for this country are registered separately.",
      entries: [
        {
          externalId: "jorf-2026-pay-transparency",
          ruleKey: "fr.pay-transparency.reporting",
          topic: "Pay transparency",
          title: "Pay transparency reporting obligations",
          description:
            "Employers above 100 staff must publish pay bands per role family and disclose the band to candidates before the first interview. No change to existing contract wording is required.",
          sourceReference: "Transposition of EU Pay Transparency Directive 2023/970",
          severity: "low",
          requirements: payTransparency.requirements,
          publishedDaysAgo: 83,
          effectiveInDays: 172,
        },
      ],
    },
  ],
};
