/**
 * The jurisdiction rule contract.
 *
 * Adding a country means adding one pack that satisfies these interfaces and
 * registering it — no changes to the monitor, the applicability engine, the AI
 * layer or the interface. A rule owns three decisions and nothing else:
 *
 *   appliesTo  — is this regulation relevant to this contract at all?
 *   evaluate   — does the current wording actually fall short, or is a fact
 *                missing that decides it?
 *   remediate  — what wording would satisfy it, and on what assumptions?
 *
 * `remediate` is deterministic and jurisdiction-authored. It is the baseline the
 * AI layer works from and the fallback when no model is configured. A rule that
 * can only ever conclude "information needed" has no remediation: nothing should
 * be drafted until a person supplies the missing fact.
 *
 * Every rule carries its verification status. Only `verified` rules backed by a
 * verified provision record may open issues for India, the United States and
 * the United Kingdom; topics nobody has verified yet are registered as
 * `PendingTopic`s, shown as coverage gaps and never evaluated.
 */
import type { ClauseCategory, Severity } from "@/shared/types";
import type {
  AuthorityType,
  FindingType,
  InstrumentType,
  JurisdictionLevel,
  RetrievalMethod,
  SourceVerification,
  VerificationStatus,
} from "@/shared/jurisdictions";

export interface ContractContext {
  contractId: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  countryCode: string;
  /** ISO 3166-2 code where the country is assessed below national level. */
  subdivisionCode: string | null;
  entityName: string;
  employmentType: string;
  contractType: string;
  termMonths: number | null;
  weeklyHours: number | null;
  startDate: string | null;
  /** Head-count of the whole organisation — several thresholds depend on it. */
  organizationHeadcount: number;
  /** Active employees the organisation has on record in this country. */
  countryHeadcount: number;
  /** Working days per week, read from the contract text where it is stated. */
  daysPerWeek: number | null;
}

export interface ClauseInput {
  id: string;
  category: ClauseCategory;
  heading: string;
  body: string;
}

export interface Finding {
  /** The exact wording at fault, quoted from the clause. */
  affectedText: string;
  /** Plain-language statement of the gap, written for an HR or legal reader. */
  explanation: string;
  /** Defaults to `discrepancy`. */
  findingType?: FindingType | undefined;
  /** The facts that would resolve a `needs_information` finding. */
  missingInformation?: string[] | undefined;
}

export interface Remediation {
  proposedClause: string;
  recommendedChange: string;
  reasoning: string;
  assumptions: string[];
  confidence: number;
}

export interface RegulationRule {
  /** Stable identity, e.g. `de.arbzg.time-recording`. */
  key: string;
  countryCode: string;
  topic: string;
  severity: Severity;
  /** Which clause categories to test, in priority order. */
  clauseCategories: ClauseCategory[];
  /** The obligations, quoted into the AI prompt and shown in the interface. */
  requirements: string[];
  /**
   * Where the rule applies: the country code for national/federal/central law,
   * or ISO 3166-2 codes for state- or nation-level law. Omitted on the original
   * single-level packs, where it means the whole country.
   */
  jurisdictions?: string[] | undefined;
  jurisdictionLevel?: JurisdictionLevel | undefined;
  /** Omitted on the original packs, which are illustrative. */
  verificationStatus?: VerificationStatus | undefined;
  /** ISO date the rule was last checked against the official text. */
  lastVerified?: string | undefined;
  /** Bumped whenever the rule's logic or requirements change. */
  version?: string | undefined;
  /**
   * Conditions that decide whether the rule applies at all, quoted to the AI
   * so it never treats an unresolved threshold as settled.
   */
  applicabilityConditions?: string[] | undefined;
  appliesTo(context: ContractContext): boolean;
  evaluate(clause: ClauseInput, context: ContractContext): Finding | null;
  remediate?:
    ((clause: ClauseInput, context: ContractContext, finding: Finding) => Remediation) | undefined;
  /**
   * Set when a regulation creates reporting or process duties but no contract
   * wording change. The monitor records the change and stops there.
   */
  contractImpact: "clause_change" | "process_only";
}

/**
 * A topic that matters in the jurisdiction but whose legal content has not been
 * verified. It is shown as a coverage gap, never evaluated, and never counted
 * towards a contract being free of issues.
 */
export interface PendingTopic {
  key: string;
  topic: string;
  jurisdictions: string[];
  reason: string;
}

export interface FeedEntry {
  externalId: string;
  ruleKey: string;
  topic: string;
  title: string;
  description: string;
  sourceReference: string;
  severity: Severity;
  requirements: string[];
  /** Dates are relative so a demo run always looks current. */
  publishedDaysAgo: number;
  effectiveInDays: number;
}

/**
 * A provision already in force, recorded from the official text. Baselines are
 * what lets the product check a contract against existing law on day one
 * without pretending a new law was just published.
 */
export interface BaselineProvision {
  externalId: string;
  ruleKey: string;
  topic: string;
  title: string;
  description: string;
  /** Human-readable citation, e.g. "Employment Rights Act 1996, s.86". */
  provision: string;
  /** Official URL of the provision itself. */
  sourceUrl: string;
  jurisdictionLevel: JurisdictionLevel;
  /** ISO 3166-2 codes it is limited to; `null` for the whole country. */
  subdivisionScope: string[] | null;
  severity: Severity;
  requirements: string[];
  /** Verified commencement date, or `null` where it was not verified. */
  effectiveDate: string | null;
  /** ISO date a person last checked the provision against the official text. */
  lastVerified: string;
}

export type ConnectorKind =
  | "static_feed"
  | "http_json"
  | "federal_register_api"
  | "ecfr_versioner"
  | "govuk_content_api"
  | "gii_xml"
  | "boe_consolidated"
  | "bwb_manifest"
  | "eurlex_cellar"
  | "rss_feed"
  | "manual";

/**
 * A specific legal instrument an API source is asked about: a German statute on
 * gesetze-im-internet.de, a consolidated Spanish law in the BOE, a Dutch
 * regulation in the BWB, an EU act by CELEX number.
 */
export interface TrackedDocument {
  /** The source's own identifier: `arbzg`, `BOE-A-2015-11430`, `BWBR0005290`, `32019L1152`. */
  id: string;
  title: string;
  instrumentType: InstrumentType;
  /** An existing rule this instrument is the legal basis of, where that is established. */
  relatedRuleKey?: string | undefined;
}

export interface SourceDefinition {
  key: string;
  sourceName: string;
  sourceUrl: string;
  sourceType: "official_gazette" | "regulator" | "case_law" | "curated" | AuthorityType;
  connector: ConnectorKind;
  entries: FeedEntry[];
  baselines?: BaselineProvision[] | undefined;
  jurisdictionLevel?: JurisdictionLevel | undefined;
  subdivisionCode?: string | undefined;
  authorityType?: AuthorityType | undefined;
  legalCategories?: string[] | undefined;
  retrievalMethod?: RetrievalMethod | undefined;
  /** Access conditions, rate limits, or why the source is manual. */
  accessNotes?: string | undefined;
  verification?: SourceVerification | undefined;
  lastVerified?: string | undefined;
  /** BCP 47 language of the source's content, e.g. `de`, `es`, `nl`, `en`. */
  language?: string | undefined;
  /** Intended interval between automated checks; omitted for manual sources. */
  checkIntervalHours?: number | undefined;
  /**
   * An official API that exists but is not wired into the monitor yet. Recorded
   * so the gap is explicit; the source stays manual until it is integrated.
   */
  availableApi?: string | undefined;
  /** Connector-specific settings (agencies, titles, page paths, tracked documents). */
  config?: Record<string, unknown> | undefined;
}

export interface JurisdictionPack {
  countryCode: string;
  name: string;
  rulePackVersion: string;
  sources: SourceDefinition[];
  rules: RegulationRule[];
  pendingTopics?: PendingTopic[] | undefined;
  /** Plain statements of what the pack does and does not cover. */
  coverageNotes?: string[] | undefined;
}

/* ------------------------------------------------------------- helpers --- */

const NUMBER_WORDS: Record<string, number> = {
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
};

/** Reads "two (2) months", "5 days" or "seven days" into a number. */
export function readQuantity(text: string, unit: RegExp): number | null {
  const pattern = new RegExp(
    `(?:([a-z]+)\\s*)?\\(?\\s*(\\d+(?:\\.\\d+)?)\\s*\\)?\\s*(?:\\([^)]*\\)\\s*)?${unit.source}`,
    "i",
  );
  const numeric = pattern.exec(text);
  if (numeric?.[2]) return Number(numeric[2]);

  const worded = new RegExp(
    `\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b[^.]{0,20}?${unit.source}`,
    "i",
  ).exec(text);
  const word = worded?.[1]?.toLowerCase();
  return word && word in NUMBER_WORDS ? (NUMBER_WORDS[word] as number) : null;
}

/** Returns the sentence containing `needle`, so findings quote real wording. */
export function sentenceContaining(body: string, needle: RegExp): string {
  const sentences = body.split(/(?<=[.;])\s+/);
  const hit = sentences.find((sentence) => needle.test(sentence));
  return (hit ?? sentences[0] ?? body).trim();
}

export function mentions(body: string, terms: string[]): boolean {
  const haystack = body.toLowerCase();
  return terms.some((term) => haystack.includes(term.toLowerCase()));
}

export function hasCurrencyAmount(body: string): boolean {
  return /(?:eur|€|£|usd|\$|inr|₹|rs\.?)\s?\d|\d[\d.,]*\s?(?:eur|€|euros?)/i.test(body);
}

/** Accepts ISO dates and the "11 January 2024" form the sample contracts use. */
export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Whole years of continuous service completed on `asOf`. */
export function completedYears(start: Date, asOf: Date = new Date()): number {
  let years = asOf.getUTCFullYear() - start.getUTCFullYear();
  const anniversary = Date.UTC(asOf.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  if (asOf.getTime() < anniversary) years -= 1;
  return Math.max(years, 0);
}

/**
 * Whether a rule's jurisdiction list reaches a contract. A country code means
 * national/federal/central law and reaches every subdivision; a subdivision code
 * reaches only that subdivision, and never a contract whose subdivision is
 * unknown.
 */
export function ruleCovers(
  jurisdictions: string[] | undefined,
  countryCode: string,
  subdivisionCode: string | null,
): boolean {
  if (!jurisdictions || jurisdictions.length === 0) return true;
  if (jurisdictions.includes(countryCode)) return true;
  return subdivisionCode !== null && jurisdictions.includes(subdivisionCode);
}

/** Reads the working pattern from contract text ("Monday to Friday", "five days per week"). */
export function readDaysPerWeek(text: string): number | null {
  if (/monday\s+(?:to|through|-|–)\s+friday/i.test(text)) return 5;
  if (/monday\s+(?:to|through|-|–)\s+saturday/i.test(text)) return 6;
  const days = readQuantity(text, /days?\s+(?:per|a|each)\s+week/);
  return days !== null && days >= 1 && days <= 7 ? days : null;
}
