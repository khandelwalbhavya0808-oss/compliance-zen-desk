/**
 * AI provider interface.
 *
 * Two implementations ship: a real model call, and the jurisdiction rule pack's
 * own deterministic remediation. Both return the same validated structure and
 * both are recorded on the draft with the provider name, so a reviewer can
 * always see what produced the wording in front of them.
 */
import type { ClauseCategory, Severity } from "@/shared/types";
import type { AnalysisOutput } from "./schema";

export interface AnalysisInput {
  countryCode: string;
  countryName: string;
  governingLaw: string | null;
  ruleKey: string | null;
  flaggedText: string;
  change: {
    title: string;
    topic: string;
    description: string;
    sourceReference: string;
    publicationDate: string;
    effectiveDate: string;
    severity: Severity;
    requirements: string[];
  };
  employee: {
    jobTitle: string;
    entityName: string;
    employmentType: string;
    contractType: string;
    weeklyHours: number | null;
    termMonths: number | null;
    startDate: string | null;
    organizationHeadcount: number;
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
