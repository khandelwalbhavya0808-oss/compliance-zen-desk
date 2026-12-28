/**
 * AI analysis orchestration.
 *
 * The workflow the whole product is built around runs through here:
 *
 *   source → change → applicability → contract clause → analysis →
 *   suggested revision → human review
 *
 * This module owns the "analysis → suggested revision" hop and nothing else. It
 * gathers the structured inputs, asks a provider, validates the answer, stores
 * it as a *draft*, and moves the issue to `draft_generated`. It never touches a
 * contract version — only an approved human review does that.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { AppError, notFound } from "../core/errors";
import { env } from "../core/env";
import { notify } from "../notifications/dispatcher";
import { recordAudit } from "../domain/audit";
import { countryName, getRule } from "../compliance/registry";
import { readDaysPerWeek } from "../compliance/rules";
import { subdivisionName, type FindingType } from "@/shared/jurisdictions";
import { createAnthropicProvider } from "./anthropic";
import { createRulePackProvider } from "./heuristic";
import { PROMPT_VERSION } from "./prompts";
import type { AiProvider, AnalysisInput, AnalysisResult } from "./provider";
import type { ClauseCategory, Severity } from "@/shared/types";

const anthropic = createAnthropicProvider();
const rulePack = createRulePackProvider();

/** Model first when configured, jurisdiction rule pack always as the floor. */
function providerChain(): AiProvider[] {
  return anthropic.available ? [anthropic, rulePack] : [rulePack];
}

export function describeEngine() {
  return {
    primary: anthropic.available ? "anthropic" : "rule-pack",
    model: anthropic.available ? env.anthropicModel : rulePack.model,
    modelConfigured: anthropic.available,
    promptVersion: PROMPT_VERSION,
  };
}

interface IssueContextRow {
  issue_id: string;
  organization_id: string;
  status: string;
  affected_clause: string;
  clause_category: string;
  section_heading: string | null;
  section_body: string | null;
  contract_id: string;
  contract_type: string;
  governing_law: string | null;
  weekly_hours: number | null;
  term_months: number | null;
  country_code: string;
  employee_id: string;
  employee_name: string;
  job_title: string;
  employment_type: string;
  start_date: string | null;
  entity_name: string | null;
  change_title: string;
  change_topic: string;
  change_description: string;
  change_source: string;
  publication_date: string;
  effective_date: string;
  severity: string;
  rule_key: string | null;
  requirements: string;
  subdivision_code: string | null;
  finding_type: string;
  missing_information: string;
  explanation: string;
  legal_citation: string | null;
  change_kind: string;
  verification_status: string;
  jurisdiction_level: string | null;
  source_url: string | null;
  verified_at: string | null;
  effective_date_known: number;
  extracted_text: string | null;
}

function parseList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

async function loadIssueContext(organizationId: string, issueId: string): Promise<IssueContextRow> {
  const row = await getDb().get<IssueContextRow>(
    `SELECT i.id AS issue_id, i.organization_id, i.status, i.affected_clause, i.clause_category,
            i.finding_type, i.missing_information, i.explanation, i.legal_citation,
            rc.change_kind, rc.verification_status, rc.jurisdiction_level, rc.source_url, rc.verified_at,
            rc.effective_date_known, v.extracted_text,
            s.heading AS section_heading, s.body AS section_body,
            c.id AS contract_id, c.contract_type, c.governing_law, c.weekly_hours, c.term_months, c.country_code,
            e.id AS employee_id, e.name AS employee_name, e.job_title, e.employment_type, e.start_date,
            e.subdivision_code,
            ent.name AS entity_name,
            rc.title AS change_title, rc.topic AS change_topic, rc.description AS change_description,
            rc.source_reference AS change_source, rc.publication_date, rc.effective_date, rc.severity,
            rc.rule_key, rc.requirements
     FROM compliance_issues i
     JOIN contracts c ON c.id = i.contract_id
     JOIN employees e ON e.id = i.employee_id
     LEFT JOIN employment_entities ent ON ent.id = c.entity_id
     LEFT JOIN contract_sections s ON s.id = i.section_id
     LEFT JOIN contract_versions v ON v.id = i.contract_version_id
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.id = ? AND i.organization_id = ?`,
    [issueId, organizationId],
  );
  if (!row) throw notFound("Compliance issue");
  return row;
}

function buildInput(
  row: IssueContextRow,
  headcount: { organization: number; country: number },
): AnalysisInput {
  const requirements = parseList(row.requirements);
  const rule = row.rule_key ? getRule(row.rule_key) : undefined;

  return {
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    subdivisionCode: row.subdivision_code,
    subdivisionName: subdivisionName(row.subdivision_code),
    governingLaw: row.governing_law,
    ruleKey: row.rule_key,
    flaggedText: row.affected_clause,
    change: {
      title: row.change_title,
      topic: row.change_topic,
      description: row.change_description,
      sourceReference: row.change_source,
      publicationDate: row.publication_date,
      effectiveDate: row.effective_date_known === 1 ? row.effective_date : null,
      severity: row.severity as Severity,
      requirements,
    },
    legalSource: {
      provision: row.legal_citation,
      url: row.source_url,
      verificationStatus: row.verification_status,
      verifiedAt: row.verified_at,
      jurisdictionLevel: row.jurisdiction_level,
      changeKind: row.change_kind,
    },
    finding: {
      type: row.finding_type as FindingType,
      explanation: row.explanation,
      missingInformation: parseList(row.missing_information),
    },
    applicabilityConditions: rule?.applicabilityConditions ?? [],
    employee: {
      jobTitle: row.job_title,
      entityName: row.entity_name ?? "—",
      employmentType: row.employment_type,
      contractType: row.contract_type,
      weeklyHours: row.weekly_hours,
      termMonths: row.term_months,
      startDate: row.start_date,
      organizationHeadcount: headcount.organization,
      countryHeadcount: headcount.country,
      daysPerWeek: readDaysPerWeek(row.extracted_text ?? ""),
    },
    clause: {
      category: row.clause_category as ClauseCategory,
      heading: row.section_heading ?? row.clause_category,
      body: row.section_body ?? row.affected_clause,
    },
    contractId: row.contract_id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
  };
}

export interface GeneratedDraft {
  draftId: string;
  provider: string;
  model: string;
  confidence: number;
  fellBackToRulePack: boolean;
}

export interface AnalysisActor {
  userId: string | null;
  label: string;
  role: string;
}

export async function generateDraftForIssue(
  organizationId: string,
  issueId: string,
  actor: AnalysisActor,
): Promise<GeneratedDraft> {
  const db = getDb();
  const row = await loadIssueContext(organizationId, issueId);

  if (row.status === "approved") {
    throw new AppError(
      "workflow_state",
      "This issue is already approved. Reopen it to draft again.",
    );
  }

  // Nothing is drafted on an unresolved question: the missing fact decides
  // whether any change is needed at all.
  if (row.finding_type === "needs_information") {
    const missing = parseList(row.missing_information);
    throw new AppError(
      "workflow_state",
      `More information is needed before a revision can be drafted${
        missing.length > 0 ? `: ${missing.join(" ")}` : "."
      }`,
    );
  }

  if (row.verification_status !== "verified" && row.verification_status !== "illustrative") {
    throw new AppError(
      "workflow_state",
      "This legal record has not been verified, so no revision can be drafted from it.",
    );
  }

  const headcountRow = await db.get<{ organization: number; country: number }>(
    `SELECT
       (SELECT COUNT(*) FROM employees WHERE organization_id = ? AND status = 'active') AS organization,
       (SELECT COUNT(*) FROM employees WHERE organization_id = ? AND status = 'active' AND country_code = ?) AS country`,
    [organizationId, organizationId, row.country_code],
  );
  const input = buildInput(row, {
    organization: headcountRow?.organization ?? 0,
    country: headcountRow?.country ?? 0,
  });

  await db.run("UPDATE compliance_issues SET status = 'analyzing', updated_at = ? WHERE id = ?", [
    new Date().toISOString(),
    issueId,
  ]);

  let result: AnalysisResult | undefined;
  let fellBack = false;
  let lastError: unknown;

  const chain = providerChain();
  for (const [index, provider] of chain.entries()) {
    try {
      result = await provider.analyze(input);
      break;
    } catch (error) {
      lastError = error;
      fellBack = true;
      // Logged as an error, not a warning: a model failure that falls back to the
      // rule pack must be visible to whoever runs the deployment. Only the code
      // and the user-safe message are recorded — provider-specific detail (HTTP
      // status, API error type) is logged by the provider itself.
      logger.error("ai.provider_failed", {
        provider: provider.name,
        issueId,
        code: error instanceof AppError ? error.code : "unexpected",
        // AppError messages are written to be user-safe; anything else (e.g. a
        // JSON parse error) may quote response text, so only its name is kept.
        reason:
          error instanceof AppError
            ? error.message
            : error instanceof Error
              ? error.name
              : typeof error,
        fallingBackTo: chain[index + 1]?.name ?? null,
      });
    }
  }

  if (!result) {
    await db.run("UPDATE compliance_issues SET status = 'detected', updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      issueId,
    ]);
    if (lastError instanceof AppError) throw lastError;
    throw new AppError("ai_unavailable", "No analysis could be produced for this issue.");
  }

  const draftId = newId("drf");
  const now = new Date().toISOString();

  await db.transaction(async () => {
    await db.run(
      "UPDATE ai_drafts SET superseded_at = ? WHERE compliance_issue_id = ? AND superseded_at IS NULL",
      [now, issueId],
    );

    await db.run(
      `INSERT INTO ai_drafts
         (id, organization_id, compliance_issue_id, summary, compliance_issue, explanation, recommended_change,
          original_text, suggested_text, assumptions, reasoning, provider, model, confidence, review_required,
          status, prompt_version, latency_ms, created_by, created_at, legal_citation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending_review', ?, ?, ?, ?, ?)`,
      [
        draftId,
        organizationId,
        issueId,
        result.output.summary,
        result.output.compliance_issue,
        result.output.explanation,
        result.output.recommended_change,
        input.clause.body,
        result.output.proposed_clause,
        JSON.stringify(result.output.assumptions),
        result.output.explanation,
        result.provider,
        result.model,
        result.output.confidence,
        PROMPT_VERSION,
        result.latencyMs,
        actor.userId,
        now,
        row.legal_citation,
      ],
    );

    await db.run(
      "UPDATE compliance_issues SET status = 'draft_generated', updated_at = ? WHERE id = ?",
      [now, issueId],
    );
  });

  await recordAudit({
    organizationId,
    userId: actor.userId,
    actorLabel: actor.label,
    actorRole: actor.role,
    action: "Generated replacement clause",
    entityType: "ai_draft",
    entityId: draftId,
    summary: `Draft created for ${input.clause.heading} — ${row.employee_name}`,
    metadata: {
      provider: result.provider,
      model: result.model,
      confidence: result.output.confidence,
      issueId,
      contractId: row.contract_id,
    },
    reason: row.change_source,
  });

  await notify({
    organizationId,
    type: "ai_draft_ready",
    title: `Draft ready — ${row.change_topic}`,
    body: `A revision of "${input.clause.heading}" for ${row.employee_name} is ready for review. It is a draft and requires human/legal approval before it can replace the live contract.`,
    entityType: "compliance_issue",
    entityId: issueId,
    link: `/app/issues/${issueId}`,
  });

  return {
    draftId,
    provider: result.provider,
    model: result.model,
    confidence: result.output.confidence,
    fellBackToRulePack: fellBack && result.provider === "rule-pack",
  };
}
