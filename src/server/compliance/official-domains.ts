/**
 * Official domains, per jurisdiction.
 *
 * A source is only trusted if its host belongs to a domain listed here for its
 * jurisdiction, and a check is only accepted if the response — after any
 * redirects — still comes from one. Matching is on domain boundaries, so
 * `gov.uk.example.com` or `boe.es-official.net` never pass because they happen
 * to contain an official-looking word.
 *
 * Each entry was confirmed as the official site of the institution named next
 * to it (2026-10-12). Domains under a registry restricted to government bodies
 * (`gov.uk`, `gov.in`, `gv.at`, `gov.pl`, `gov.cz`, `gov.pt`, `europa.eu`) are
 * listed as suffixes; everything else is listed by its exact registered domain.
 */

export const OFFICIAL_DOMAINS: Record<string, string[]> = {
  // Supranational
  EU: ["europa.eu"], // EU institutions: EUR-Lex, Publications Office, European Commission

  // Original packs, now with full registries
  DE: [
    "gesetze-im-internet.de", // Federal Ministry of Justice / juris — federal legislation
    "recht.bund.de", // Federal Law Gazette (Bundesgesetzblatt) promulgation platform
    "bmas.de", // Federal Ministry of Labour and Social Affairs
  ],
  ES: [
    "boe.es", // Agencia Estatal Boletín Oficial del Estado
    "mites.gob.es", // Ministry of Labour and Social Economy
    "seg-social.es", // Social Security
  ],
  FR: [
    "legifrance.gouv.fr", // DILA — Légifrance
    "travail-emploi.gouv.fr", // Ministry of Labour
    "code.travail.gouv.fr", // Code du travail numérique (Ministry of Labour)
  ],
  IE: [
    "irishstatutebook.ie", // Office of the Attorney General — Irish Statute Book
    "lawreform.ie", // Law Reform Commission — Revised Acts
    "workplacerelations.ie", // Workplace Relations Commission
    "enterprise.gov.ie", // Department of Enterprise, Tourism and Employment
    "gov.ie", // Government of Ireland
  ],
  NL: [
    "wetten.overheid.nl", // Wettenbank (KOOP)
    "officiele-overheidspublicaties.nl", // KOOP repository (BWB manifests)
    "officielebekendmakingen.nl", // Staatsblad and Staatscourant
    "government.nl", // Government of the Netherlands (English)
    "rijksoverheid.nl", // Government of the Netherlands (Dutch)
  ],

  // Previously added packs
  GB: ["gov.uk", "acas.org.uk"],
  US: [
    "federalregister.gov",
    "ecfr.gov",
    "dol.gov",
    "eeoc.gov",
    "osha.gov",
    "leginfo.legislature.ca.gov",
    "dir.ca.gov",
    "dol.ny.gov",
    "twc.texas.gov",
  ],
  IN: ["gov.in", "indiacode.nic.in"],

  // Sources-only registries for other supported countries
  AT: ["gv.at"], // RIS (Federal Chancellery), Ministry of Labour and Social Affairs
  BE: ["ejustice.just.fgov.be", "emploi.belgique.be"], // Belgian Official Journal, FPS Employment
  CZ: ["gov.cz"], // e-Sbírka, Ministry of Labour and Social Affairs
  DK: ["retsinformation.dk", "bm.dk"], // Retsinformation, Ministry of Employment
  FI: ["finlex.fi", "tem.fi"], // Finlex (Ministry of Justice), Ministry of Economic Affairs and Employment
  IT: ["normattiva.it", "gazzettaufficiale.it", "lavoro.gov.it"],
  PL: ["gov.pl"], // ISAP / Sejm ELI API, Ministry of Family, Labour and Social Policy
  PT: ["diariodarepublica.pt", "gov.pt"], // Diário da República, ACT (labour inspectorate)
  SE: ["riksdagen.se", "regeringen.se", "av.se"], // Riksdag (SFS), Government Offices, Work Environment Authority
};

/** True when `host` is, or is a subdomain of, an official domain for the jurisdiction. */
export function isOfficialHost(jurisdiction: string, host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  return (OFFICIAL_DOMAINS[jurisdiction] ?? []).some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`),
  );
}

export function isOfficialUrl(jurisdiction: string, url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && isOfficialHost(jurisdiction, parsed.host);
  } catch {
    return false;
  }
}
