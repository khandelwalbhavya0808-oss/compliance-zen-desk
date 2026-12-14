/**
 * AI provider interface.
 *
 * Two implementations ship: a real model call, and the jurisdiction rule pack's
 * own deterministic remediation. Both return the same validated structure and
 * both are recorded on the draft with the provider name, so a reviewer can
 * always see what produced the wording in front of them.
 *
 * The input carries the legal source as evidence — the provision, its official
 * URL and how it was verified — so a provider can only reason from what was
 * actually checked, and the validator can reject anything cited beyond it.
 */
import type { FindingType } from "@/shared/jurisdictions";
import type { ClauseCategory, Severity } from "@/shared/types";
import type { AnalysisOutput } from "./schema";

export interface AnalysisInput {
  countryCode: string;
  countryName: string;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  governingLaw: string | null;
  ruleKey: string | null;
  flaggedText: string;
  change: {
    title: string;
    topic: string;
    description: string;
    sourceReference: string;
    publicationDate: string;
    /** `null` for a provision already in force, or when the date is unknown. */
    effectiveDate: string | null;
    severity: Severity;
    requirements: string[];
  };
  legalSource: {
    provision: string | null;
    url: string | null;
    verificationStatus: string;
    verifiedAt: string | null;
    jurisdictionLevel: string | null;
    changeKind: string;
  };
  finding: {
    type: FindingType;
    explanation: string;
    missingInformation: string[];
  };
  applicabilityConditions: string[];
  employee: {
    jobTitle: string;
    entityName: string;
    employmentType: string;
    contractType: string;
    weeklyHours: number | null;
    termMonths: number | null;
    startDate: string | null;
    organizationHeadcount: number;
    countryHeadcount: number;
    daysPerWeek: number | null;
  };
  clause: {
    category: ClauseCategory;
    heading: string;
    body: string;
  };
  contractId: string;
  employeeId: string;
  employeeName: string;
}

export interface AnalysisResult {
  output: AnalysisOutput;
  provider: string;
  model: string;
  latencyMs: number;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  readonly available: boolean;
  analyze(input: AnalysisInput): Promise<AnalysisResult>;
}
