/**
 * Jurisdiction registry.
 *
 * The MVP monitors five carefully chosen jurisdictions rather than claiming
 * global coverage. `COUNTRY_DIRECTORY` lists everywhere the organisation may
 * employ people; `JURISDICTION_PACKS` lists where active monitoring exists
 * today. The interface reads both, so a country an organisation employs in but
 * that is not yet monitored is shown as exactly that instead of quietly
 * appearing compliant.
 */
import { germanyPack } from "./jurisdictions/germany";
import { spainPack } from "./jurisdictions/spain";
import { netherlandsPack } from "./jurisdictions/netherlands";
import { irelandPack } from "./jurisdictions/ireland";
import { francePack } from "./jurisdictions/france";
import type { JurisdictionPack, RegulationRule } from "./rules";

export const JURISDICTION_PACKS: JurisdictionPack[] = [
  germanyPack,
  spainPack,
  netherlandsPack,
  irelandPack,
  francePack,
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
  { code: "IT", name: "Italy" },
  { code: "NL", name: "Netherlands" },
  { code: "PL", name: "Poland" },
  { code: "PT", name: "Portugal" },
  { code: "SE", name: "Sweden" },
  { code: "GB", name: "United Kingdom" },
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

export function isMonitored(countryCode: string): boolean {
  return JURISDICTION_PACKS.some((pack) => pack.countryCode === countryCode);
}

export function countryName(code: string): string {
  return COUNTRY_DIRECTORY.find((c) => c.code === code)?.name ?? code;
}
