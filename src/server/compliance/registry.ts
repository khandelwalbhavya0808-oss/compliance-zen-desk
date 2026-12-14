/**
 * Jurisdiction registry.
 *
 * Kindred monitors a small number of carefully chosen jurisdictions rather than
 * claiming global coverage. `COUNTRY_DIRECTORY` lists everywhere the
 * organisation may employ people; `JURISDICTION_PACKS` lists where active
 * monitoring exists today. The interface reads both, so a country an
 * organisation employs in but that is not yet monitored is shown as exactly
 * that instead of quietly appearing compliant.
 */
import { germanyPack } from "./jurisdictions/germany";
import { spainPack } from "./jurisdictions/spain";
import { netherlandsPack } from "./jurisdictions/netherlands";
import { irelandPack } from "./jurisdictions/ireland";
import { francePack } from "./jurisdictions/france";
import { indiaPack } from "./jurisdictions/india";
import { unitedStatesPack } from "./jurisdictions/united-states";
import { unitedKingdomPack } from "./jurisdictions/united-kingdom";
import { europeanUnionPack } from "./jurisdictions/european-union";
import { SOURCES_ONLY_PACKS } from "./jurisdictions/european-registries";
import { SUPRANATIONAL_JURISDICTIONS } from "@/shared/jurisdictions";
import type { JurisdictionPack, RegulationRule, SourceDefinition } from "./rules";

export const JURISDICTION_PACKS: JurisdictionPack[] = [
  germanyPack,
  spainPack,
  netherlandsPack,
  irelandPack,
  francePack,
  indiaPack,
  unitedStatesPack,
  unitedKingdomPack,
  // Sources only — no rules, so these never mark a contract as assessed.
  europeanUnionPack,
  ...SOURCES_ONLY_PACKS,
];

/** Every country the product knows how to file an employee under. */
export const COUNTRY_DIRECTORY: Array<{ code: string; name: string }> = [
  { code: "AT", name: "Austria" },
  { code: "BE", name: "Belgium" },
  { code: "CZ", name: "Czechia" },
  { code: "DE", name: "Germany" },
  { code: "DK", name: "Denmark" },
  { code: "ES", name: "Spain" },
  { code: "FI", name: "Finland" },
  { code: "FR", name: "France" },
  { code: "IE", name: "Ireland" },
  { code: "IN", name: "India" },
  { code: "IT", name: "Italy" },
  { code: "NL", name: "Netherlands" },
  { code: "PL", name: "Poland" },
  { code: "PT", name: "Portugal" },
  { code: "SE", name: "Sweden" },
  { code: "GB", name: "United Kingdom" },
  { code: "US", name: "United States" },
];

export function getPack(countryCode: string): JurisdictionPack | undefined {
  return JURISDICTION_PACKS.find((pack) => pack.countryCode === countryCode);
}

export function getRule(ruleKey: string): RegulationRule | undefined {
  for (const pack of JURISDICTION_PACKS) {
    const rule = pack.rules.find((r) => r.key === ruleKey);
    if (rule) return rule;
  }
  return undefined;
}

export function getSourceDefinition(
  countryCode: string,
  sourceName: string,
): SourceDefinition | undefined {
  return getPack(countryCode)?.sources.find((source) => source.sourceName === sourceName);
}

/**
 * A country is monitored when at least one rule runs against contracts there.
 * Registered sources alone do not count: a country with sources but no rules
 * stays "not assessed".
 */
export function isMonitored(countryCode: string): boolean {
  return JURISDICTION_PACKS.some(
    (pack) => pack.countryCode === countryCode && pack.rules.length > 0,
  );
}

export function countryName(code: string): string {
  return (
    COUNTRY_DIRECTORY.find((c) => c.code === code)?.name ??
    SUPRANATIONAL_JURISDICTIONS.find((c) => c.code === code)?.name ??
    code
  );
}

export interface PackCoverage {
  countryCode: string;
  countryName: string;
  rulePackVersion: string;
  activeRules: Array<{
    key: string;
    topic: string;
    jurisdictions: string[];
    level: string | null;
    verificationStatus: string;
    lastVerified: string | null;
  }>;
  pendingTopics: Array<{ key: string; topic: string; jurisdictions: string[]; reason: string }>;
  notes: string[];
}

/** What each pack covers and what it does not — shown so gaps are never implied away. */
export function listPackCoverage(): PackCoverage[] {
  return JURISDICTION_PACKS.map((pack) => ({
    countryCode: pack.countryCode,
    countryName: pack.name,
    rulePackVersion: pack.rulePackVersion,
    activeRules: pack.rules.map((rule) => ({
      key: rule.key,
      topic: rule.topic,
      jurisdictions: rule.jurisdictions ?? [pack.countryCode],
      level: rule.jurisdictionLevel ?? null,
      verificationStatus: rule.verificationStatus ?? "illustrative",
      lastVerified: rule.lastVerified ?? null,
    })),
    pendingTopics: pack.pendingTopics ?? [],
    notes: pack.coverageNotes ?? [
      "Original demonstration pack. Its feed entries are illustrative samples, not verified legal updates.",
    ],
  }));
}
