/**
 * European Union source registry.
 *
 * The EU publishes law; nobody is employed "in the EU". This pack therefore has
 * sources and no rules, and the EU is never offered as a country of employment.
 * Records from these sources stay at EU level:
 *
 *   - a regulation (e.g. the GDPR) applies directly, but is still only
 *     recorded here — no verified rule in this product evaluates it yet;
 *   - a directive binds Member States and reaches contracts only through
 *     national implementing law, so it is never assessed against a contract.
 *
 * Tracked acts were confirmed against the Publications Office's records (CELEX
 * number and official English title) on 2026-10-12. Transposition deadlines
 * are not recorded because they were not verified.
 */
import type { JurisdictionPack } from "../rules";

const VERIFIED_ON = "2026-10-12";

export const europeanUnionPack: JurisdictionPack = {
  countryCode: "EU",
  name: "European Union",
  rulePackVersion: "eu-sources-2026.10",
  rules: [],
  coverageNotes: [
    "EU sources are registered for monitoring only. No rule evaluates an EU instrument directly against a contract.",
    "Links from a directive to the national law implementing it are recorded only where an existing rule already names that relationship.",
  ],
  sources: [
    {
      key: "eu-cellar",
      sourceName: "EUR-Lex — EU Publications Office (Cellar)",
      sourceUrl: "https://eur-lex.europa.eu/",
      sourceType: "legislature",
      authorityType: "legislature",
      jurisdictionLevel: "supranational",
      legalCategories: [
        "working_hours",
        "leave",
        "compensation",
        "employee_rights",
        "data_protection",
      ],
      connector: "eurlex_cellar",
      retrievalMethod: "api",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      language: "en",
      checkIntervalHours: 24,
      accessNotes:
        "EUR-Lex web pages answer automated clients with a challenge page, so acts are tracked through the Publications Office's public SPARQL endpoint (publications.europa.eu), which holds the same data. Two queries per check. A new corrigendum, amending act or consolidated version linked to a tracked act is recorded as a change.",
      config: {
        documents: [
          {
            id: "32003L0088",
            title: "Working Time Directive 2003/88/EC",
            instrumentType: "eu_directive",
          },
          {
            id: "32019L1152",
            title: "Transparent and Predictable Working Conditions Directive (EU) 2019/1152",
            instrumentType: "eu_directive",
          },
          {
            id: "32019L1158",
            title: "Work-Life Balance Directive (EU) 2019/1158",
            instrumentType: "eu_directive",
          },
          {
            id: "32022L2041",
            title: "Adequate Minimum Wages Directive (EU) 2022/2041",
            instrumentType: "eu_directive",
          },
          {
            id: "32023L0970",
            title: "Pay Transparency Directive (EU) 2023/970",
            instrumentType: "eu_directive",
            // The French pack's pay-transparency rule is the transposition of
            // this directive and says so in its own source reference.
            relatedRuleKey: "fr.pay-transparency.reporting",
          },
          {
            id: "32024L2831",
            title: "Platform Work Directive (EU) 2024/2831",
            instrumentType: "eu_directive",
          },
          {
            id: "32016R0679",
            title: "General Data Protection Regulation (EU) 2016/679",
            instrumentType: "eu_regulation",
          },
        ],
      },
      entries: [],
    },
    {
      key: "eu-dg-empl",
      sourceName: "European Commission — Employment, Social Affairs and Inclusion",
      sourceUrl: "https://employment-social-affairs.ec.europa.eu/",
      sourceType: "government_guidance",
      authorityType: "government_guidance",
      jurisdictionLevel: "supranational",
      legalCategories: ["employee_rights", "working_hours", "compensation"],
      connector: "manual",
      retrievalMethod: "manual",
      verification: "verified",
      lastVerified: VERIFIED_ON,
      language: "en",
      accessNotes:
        "Commission policy pages, proposals and implementation reports. Guidance and proposals are not binding law. No API; reviewed manually.",
      entries: [],
    },
  ],
};
