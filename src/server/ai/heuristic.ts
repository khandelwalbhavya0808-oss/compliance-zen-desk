/**
 * Rule-pack provider.
 *
 * When no model is configured — or when a model's answer fails validation —
 * the jurisdiction's own `remediate` function produces the draft. That wording
 * was written against the regulation by whoever authored the rule pack, so it is
 * the more conservative answer, not a placeholder.
 *
 * It carries the same "requires human review" flag as any other draft, and the
 * reviewer sees `rule-pack` as the provider rather than a model name.
 */
import { AppError } from "../core/errors";
import { getRule } from "../compliance/registry";
import { validateAnalysis } from "./schema";
import { PROMPT_VERSION } from "./prompts";
import type { AiProvider, AnalysisInput, AnalysisResult } from "./provider";
import type { ContractContext } from "../compliance/rules";

export function createRulePackProvider(): AiProvider {
  return {
    name: "rule-pack",
    model: `deterministic/${PROMPT_VERSION}`,
    available: true,

    async analyze(input: AnalysisInput): Promise<AnalysisResult> {
      const startedAt = Date.now();
      const rule = input.ruleKey ? getRule(input.ruleKey) : undefined;
      if (!rule) {
        throw new AppError(
          "ai_unavailable",
          "No jurisdiction rule is available to draft this revision.",
        );
      }

      const context: ContractContext = {
        contractId: input.contractId,
        employeeId: input.employeeId,
        employeeName: input.employeeName,
        jobTitle: input.employee.jobTitle,
        countryCode: input.countryCode,
        entityName: input.employee.entityName,
        employmentType: input.employee.employmentType,
        contractType: input.employee.contractType,
        termMonths: input.employee.termMonths,
        weeklyHours: input.employee.weeklyHours,
        startDate: input.employee.startDate,
        organizationHeadcount: input.employee.organizationHeadcount,
      };

      const clause = {
        id: "clause",
        category: input.clause.category,
        heading: input.clause.heading,
        body: input.clause.body,
      };

      const finding = { affectedText: input.flaggedText, explanation: input.change.description };
      const remediation = rule.remediate(clause, context, finding);

      const output = validateAnalysis(
        {
          summary: `${input.change.title}. ${input.change.description}`.slice(0, 1190),
          affected_clause: input.clause.heading,
          compliance_issue: rule.requirements.join(" "),
          explanation: buildExplanation(input),
          recommended_change: remediation.recommendedChange,
          proposed_clause: remediation.proposedClause,
          assumptions: remediation.assumptions,
          confidence: remediation.confidence,
          review_required: true,
        },
        { originalClause: input.clause.body },
      );

      return {
        output,
        provider: "rule-pack",
        model: `deterministic/${rule.key}`,
        latencyMs: Date.now() - startedAt,
      };
    },
  };
}

function buildExplanation(input: AnalysisInput): string {
  return [
    `The clause "${input.clause.heading}" is measured against ${input.change.sourceReference}, which takes effect on ${input.change.effectiveDate}.`,
    `Flagged wording: "${truncate(input.flaggedText, 320)}".`,
    `The obligations that apply are: ${input.change.requirements.join(" ")}`,
  ].join(" ");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}
