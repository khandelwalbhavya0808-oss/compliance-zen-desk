/**
 * Sub-national jurisdictions.
 *
 * India, the United States and the United Kingdom cannot be assessed at country
 * level alone: Indian labour law is split between the Centre and the states, US
 * employment law between federal, state and local government, and the UK has
 * separate statute books for Great Britain and Northern Ireland. An employee in
 * one of these countries is filed under an ISO 3166-2 subdivision, and rules
 * are scoped to the level they actually apply at.
 *
 * Shared by the server (validation, applicability) and the interface (the
 * employee form and the country tag), so the two never disagree on a code.
 */

export type SubdivisionLevel = "state" | "union_territory" | "district" | "nation";

export interface Subdivision {
  code: string;
  name: string;
  level: SubdivisionLevel;
}

const INDIA: Subdivision[] = [
  { code: "IN-DL", name: "Delhi", level: "union_territory" },
  { code: "IN-GJ", name: "Gujarat", level: "state" },
  { code: "IN-HR", name: "Haryana", level: "state" },
  { code: "IN-KA", name: "Karnataka", level: "state" },
  { code: "IN-MH", name: "Maharashtra", level: "state" },
  { code: "IN-TN", name: "Tamil Nadu", level: "state" },
  { code: "IN-UP", name: "Uttar Pradesh", level: "state" },
  { code: "IN-WB", name: "West Bengal", level: "state" },
];

const US_STATES: Array<[string, string]> = [
  ["AL", "Alabama"],
  ["AK", "Alaska"],
  ["AZ", "Arizona"],
  ["AR", "Arkansas"],
  ["CA", "California"],
  ["CO", "Colorado"],
  ["CT", "Connecticut"],
  ["DE", "Delaware"],
  ["FL", "Florida"],
  ["GA", "Georgia"],
  ["HI", "Hawaii"],
  ["ID", "Idaho"],
  ["IL", "Illinois"],
  ["IN", "Indiana"],
  ["IA", "Iowa"],
  ["KS", "Kansas"],
  ["KY", "Kentucky"],
  ["LA", "Louisiana"],
  ["ME", "Maine"],
  ["MD", "Maryland"],
  ["MA", "Massachusetts"],
  ["MI", "Michigan"],
  ["MN", "Minnesota"],
  ["MS", "Mississippi"],
  ["MO", "Missouri"],
  ["MT", "Montana"],
  ["NE", "Nebraska"],
  ["NV", "Nevada"],
  ["NH", "New Hampshire"],
  ["NJ", "New Jersey"],
  ["NM", "New Mexico"],
  ["NY", "New York"],
  ["NC", "North Carolina"],
  ["ND", "North Dakota"],
  ["OH", "Ohio"],
  ["OK", "Oklahoma"],
  ["OR", "Oregon"],
  ["PA", "Pennsylvania"],
  ["RI", "Rhode Island"],
  ["SC", "South Carolina"],
  ["SD", "South Dakota"],
  ["TN", "Tennessee"],
  ["TX", "Texas"],
  ["UT", "Utah"],
  ["VT", "Vermont"],
  ["VA", "Virginia"],
  ["WA", "Washington"],
  ["WV", "West Virginia"],
  ["WI", "Wisconsin"],
  ["WY", "Wyoming"],
];

const UNITED_STATES: Subdivision[] = [
  ...US_STATES.map(([code, name]): Subdivision => ({ code: `US-${code}`, name, level: "state" })),
  { code: "US-DC", name: "District of Columbia", level: "district" } satisfies Subdivision,
].sort((a, b) => a.name.localeCompare(b.name));

const UNITED_KINGDOM: Subdivision[] = [
  { code: "GB-ENG", name: "England", level: "nation" },
  { code: "GB-NIR", name: "Northern Ireland", level: "nation" },
  { code: "GB-SCT", name: "Scotland", level: "nation" },
  { code: "GB-WLS", name: "Wales", level: "nation" },
];

export const SUBDIVISIONS: Record<string, Subdivision[]> = {
  IN: INDIA,
  US: UNITED_STATES,
  GB: UNITED_KINGDOM,
};

/** Label for the subdivision field, in the country's own terms. */
export const SUBDIVISION_LABELS: Record<string, string> = {
  IN: "State or union territory",
  US: "State",
  GB: "Nation",
};

/** Countries whose employees cannot be assessed without a subdivision. */
export function requiresSubdivision(countryCode: string): boolean {
  return countryCode in SUBDIVISIONS;
}

export function subdivisionsFor(countryCode: string): Subdivision[] {
  return SUBDIVISIONS[countryCode] ?? [];
}

export function findSubdivision(code: string | null | undefined): Subdivision | undefined {
  if (!code) return undefined;
  const country = code.split("-")[0] ?? "";
  return SUBDIVISIONS[country]?.find((subdivision) => subdivision.code === code);
}

export function subdivisionName(code: string | null | undefined): string | null {
  return findSubdivision(code)?.name ?? null;
}

export function isValidSubdivision(countryCode: string, code: string): boolean {
  return subdivisionsFor(countryCode).some((subdivision) => subdivision.code === code);
}

/** Great Britain (England, Wales, Scotland) shares one employment statute book. */
export const GREAT_BRITAIN = ["GB-ENG", "GB-WLS", "GB-SCT"] as const;

// ---------------------------------------------------------------------------
// Vocabulary for regulatory sources and records.
// ---------------------------------------------------------------------------

export type JurisdictionLevel =
  "supranational" | "national" | "federal" | "central" | "state" | "nation" | "local";

export const JURISDICTION_LEVEL_LABELS: Record<JurisdictionLevel, string> = {
  supranational: "European Union",
  national: "National",
  federal: "Federal",
  central: "Central",
  state: "State",
  nation: "Nation",
  local: "Local",
};

/**
 * How trustworthy a stored legal record is.
 *
 * - `verified`: checked by a person against the official text; may drive issues.
 * - `retrieved`: fetched from an official API but not legally analysed; never
 *   drives an issue on its own.
 * - `illustrative`: sample content from the original demonstration packs, kept
 *   for the demo workflow and labelled as such.
 * - `requires_verification`: registered but not confirmed; inactive.
 */
export type VerificationStatus =
  "verified" | "retrieved" | "illustrative" | "requires_verification";

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  verified: "Verified provision",
  retrieved: "Retrieved, not analysed",
  illustrative: "Illustrative sample",
  requires_verification: "Requires verification",
};

export type ChangeKind =
  | "baseline"
  | "new"
  | "amendment"
  | "correction"
  | "proposed"
  | "notice"
  | "guidance_update"
  | "update";

export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = {
  baseline: "Provision in force",
  new: "New law",
  amendment: "Amendment",
  correction: "Correction",
  proposed: "Proposed rule",
  notice: "Notice",
  guidance_update: "Guidance updated",
  update: "Update",
};

/**
 * What the applicability engine concluded about one contract.
 *
 * - `discrepancy`: the wording conflicts with a verified requirement.
 * - `potential_issue`: the wording may conflict; a reviewer must confirm.
 * - `needs_information`: whether the rule applies, or what it requires, turns on
 *   a fact the system does not hold. Drafting is blocked until it is supplied.
 */
export type FindingType = "discrepancy" | "potential_issue" | "needs_information";

export const FINDING_TYPE_LABELS: Record<FindingType, string> = {
  discrepancy: "Discrepancy",
  potential_issue: "Potential issue",
  needs_information: "Information needed",
};

export type AuthorityType =
  | "legislature"
  | "official_gazette"
  | "ministry"
  | "regulator"
  | "statutory_body"
  | "government_guidance"
  | "curated";

export const AUTHORITY_TYPE_LABELS: Record<AuthorityType, string> = {
  legislature: "Legislation database",
  official_gazette: "Official gazette",
  ministry: "Ministry",
  regulator: "Regulator",
  statutory_body: "Statutory body",
  government_guidance: "Government guidance",
  curated: "Curated feed",
};

export type RetrievalMethod = "api" | "manual" | "static_feed";

export const RETRIEVAL_METHOD_LABELS: Record<RetrievalMethod, string> = {
  api: "Official API",
  manual: "Manual review",
  static_feed: "Bundled sample feed",
};

export type SourceVerification = "verified" | "access_restricted" | "unverified";

export const SOURCE_VERIFICATION_LABELS: Record<SourceVerification, string> = {
  verified: "Official source confirmed",
  access_restricted: "Official; blocks automated access",
  unverified: "Not yet confirmed",
};

/**
 * What kind of legal material a record is. Binding law, its official
 * publication, EU instruments that need national implementation, and guidance
 * are kept apart so guidance is never mistaken for law and a directive is never
 * applied to a contract as if it were national law.
 */
export type InstrumentType =
  | "statute"
  | "statutory_instrument"
  | "gazette_publication"
  | "eu_regulation"
  | "eu_directive"
  | "eu_corrigendum"
  | "eu_consolidated_text"
  | "government_notice"
  | "regulatory_decision"
  | "guidance"
  | "proposal";

export const INSTRUMENT_TYPE_LABELS: Record<InstrumentType, string> = {
  statute: "Primary legislation",
  statutory_instrument: "Regulation / statutory instrument",
  gazette_publication: "Official gazette publication",
  eu_regulation: "EU regulation (directly applicable)",
  eu_directive: "EU directive (requires national implementation)",
  eu_corrigendum: "EU corrigendum",
  eu_consolidated_text: "EU consolidated text",
  government_notice: "Government notice",
  regulatory_decision: "Regulatory decision",
  guidance: "Government guidance (not binding law)",
  proposal: "Proposed legislation",
};

/**
 * The state of a source as a whole, derived from what has actually happened to
 * it — never from the fact that it was registered.
 */
export type SourceStatus =
  | "registered"
  | "verified"
  | "monitoring_operational"
  | "temporarily_unavailable"
  | "manual_review"
  | "requires_manual_verification"
  | "sample_feed"
  | "inactive";

export const SOURCE_STATUS_LABELS: Record<SourceStatus, string> = {
  registered: "Registered",
  verified: "Verified, not yet checked",
  monitoring_operational: "Monitoring operational",
  temporarily_unavailable: "Temporarily unavailable",
  manual_review: "Manual review",
  requires_manual_verification: "Requires manual verification",
  sample_feed: "Sample feed (illustrative)",
  inactive: "Inactive",
};

/** Jurisdictions above country level. Never offered as a country of employment. */
export const SUPRANATIONAL_JURISDICTIONS: Array<{ code: string; name: string }> = [
  { code: "EU", name: "European Union" },
];
