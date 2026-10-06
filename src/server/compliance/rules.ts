/**
 * The jurisdiction rule contract.
 *
 * Adding a country means adding one pack that satisfies these interfaces and
 * registering it — no changes to the monitor, the applicability engine, the AI
 * layer or the interface. A rule owns three decisions and nothing else:
 *
 *   appliesTo  — is this regulation relevant to this contract at all?
 *   evaluate   — does the current wording actually fall short?
 *   remediate  — what wording would satisfy it, and on what assumptions?
 *
 * `remediate` is deterministic and jurisdiction-authored. It is the baseline the
 * AI layer works from and the fallback when no model is configured, which keeps
 * a legally-meaningful proposal in the workflow even without an API key.
 */
import type { ClauseCategory, Severity } from "@/shared/types";

export interface ContractContext {
  contractId: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  countryCode: string;
  entityName: string;
  employmentType: string;
  contractType: string;
  termMonths: number | null;
  weeklyHours: number | null;
  startDate: string | null;
  /** Head-count of the whole organisation — several thresholds depend on it. */
  organizationHeadcount: number;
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
  appliesTo(context: ContractContext): boolean;
  evaluate(clause: ClauseInput, context: ContractContext): Finding | null;
  remediate(clause: ClauseInput, context: ContractContext, finding: Finding): Remediation;
  /**
   * Set when a regulation creates reporting or process duties but no contract
   * wording change. The monitor records the change and stops there.
   */
  contractImpact: "clause_change" | "process_only";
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

export interface SourceDefinition {
  key: string;
  sourceName: string;
  sourceUrl: string;
  sourceType: "official_gazette" | "regulator" | "case_law" | "curated";
  connector: "static_feed" | "http_json";
  entries: FeedEntry[];
}

export interface JurisdictionPack {
  countryCode: string;
  name: string;
  rulePackVersion: string;
  sources: SourceDefinition[];
  rules: RegulationRule[];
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
  return /(?:eur|€|£|usd|\$)\s?\d|\d[\d.,]*\s?(?:eur|€|euros?)/i.test(body);
}
