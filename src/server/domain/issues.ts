/**
 * Compliance issues — one regulation meeting one contract.
 *
 * An issue is the unit of work in the review queue. It carries the clause it
 * concerns, the explanation of the gap, the drafts produced for it and the
 * decisions taken on it, which together are the evidence trail behind any
 * version change.
 */
import { getDb } from "../db/driver";
import { notFound } from "../core/errors";
import { countryName } from "../compliance/registry";
import {
  subdivisionName,
  type ChangeKind,
  type FindingType,
  type VerificationStatus,
} from "@/shared/jurisdictions";
import {
  AI_DISCLAIMER,
  type ClauseCategory,
  type IssueStatus,
  type Severity,
} from "@/shared/types";

export interface IssueSummary {
  id: string;
  status: IssueStatus;
  severity: Severity;
  clauseCategory: ClauseCategory;
  clauseHeading: string;
  affectedClause: string;
  explanation: string;
  openedAt: string;
  contractId: string;
  contractTitle: string;
  contractVersionLabel: string | null;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  entityName: string;
  countryCode: string;
  countryName: string;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  changeId: string;
  changeTitle: string;
  changeTopic: string;
  /** `null` for a provision in force or an unknown date. */
  effectiveDate: string | null;
  inForce: boolean;
  changeKind: ChangeKind;
  verificationStatus: VerificationStatus;
  findingType: FindingType;
  missingInformation: string[];
  /** ISO 3166-1/2 code of the jurisdiction the issue was assessed under. */
  jurisdictionCode: string | null;
  legalCitation: string | null;
  sourceUrl: string | null;
  hasDraft: boolean;
  draftConfidence: number | null;
  /** Raised on sample data (the guided first run or the demo seed). */
  isSample: boolean;
}

interface IssueRow {
  id: string;
  organization_id: string;
  status: string;
  severity: string;
  clause_category: string;
  clause_heading: string | null;
  affected_clause: string;
  explanation: string;
  opened_at: string;
  contract_id: string;
  contract_title: string;
  version_label: string | null;
  employee_id: string;
  employee_name: string;
  job_title: string;
  entity_name: string | null;
  country_code: string;
  change_id: string;
  change_title: string;
  change_topic: string;
  effective_date: string;
  effective_date_known: number;
  change_kind: string;
  verification_status: string;
  source_url: string | null;
  subdivision_code: string | null;
  finding_type: string;
  missing_information: string;
  jurisdiction_code: string | null;
  legal_citation: string | null;
  draft_confidence: number | null;
  is_demo: number;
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

const ISSUE_COLUMNS = `
  i.id, i.organization_id, i.status, i.severity, i.clause_category, i.affected_clause, i.explanation,
  i.opened_at, i.contract_id, i.employee_id, i.finding_type, i.missing_information, i.jurisdiction_code,
  i.legal_citation,
  s.heading AS clause_heading,
  c.title AS contract_title, c.country_code, c.is_demo,
  v.label AS version_label,
  e.name AS employee_name, e.job_title, e.subdivision_code,
  ent.name AS entity_name,
  rc.id AS change_id, rc.title AS change_title, rc.topic AS change_topic, rc.effective_date,
  rc.effective_date_known, rc.change_kind, rc.verification_status, rc.source_url,
  (SELECT d.confidence FROM ai_drafts d
    WHERE d.compliance_issue_id = i.id AND d.superseded_at IS NULL
    ORDER BY d.created_at DESC LIMIT 1) AS draft_confidence`;

/** Only the detail view needs the clause body and the regulation's full text. */
const ISSUE_DETAIL_COLUMNS = `${ISSUE_COLUMNS},
  s.body AS section_body,
  rc.description AS change_description,
  rc.source_reference AS change_source,
  rc.requirements,
  rc.publication_date`;

const ISSUE_FROM = `
  FROM compliance_issues i
  JOIN contracts c ON c.id = i.contract_id
  JOIN employees e ON e.id = i.employee_id
  LEFT JOIN employment_entities ent ON ent.id = c.entity_id
  LEFT JOIN contract_sections s ON s.id = i.section_id
  LEFT JOIN contract_versions v ON v.id = i.contract_version_id
  JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id`;

function toSummary(row: IssueRow): IssueSummary {
  const effectiveDate = row.effective_date_known === 1 ? row.effective_date : null;
  const baseline = row.change_kind === "baseline";
  return {
    id: row.id,
    status: row.status as IssueStatus,
    severity: row.severity as Severity,
    clauseCategory: row.clause_category as ClauseCategory,
    clauseHeading: row.clause_heading ?? row.clause_category,
    affectedClause: row.affected_clause,
    explanation: row.explanation,
    openedAt: row.opened_at,
    contractId: row.contract_id,
    contractTitle: row.contract_title,
    contractVersionLabel: row.version_label,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    jobTitle: row.job_title,
    entityName: row.entity_name ?? "—",
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    subdivisionCode: row.subdivision_code,
    subdivisionName: subdivisionName(row.subdivision_code),
    changeId: row.change_id,
    changeTitle: row.change_title,
    changeTopic: row.change_topic,
    effectiveDate,
    inForce:
      baseline ||
      (effectiveDate !== null && effectiveDate <= new Date().toISOString().slice(0, 10)),
    changeKind: row.change_kind as ChangeKind,
    verificationStatus: row.verification_status as VerificationStatus,
    findingType: row.finding_type as FindingType,
    missingInformation: parseList(row.missing_information),
    jurisdictionCode: row.jurisdiction_code,
    legalCitation: row.legal_citation,
    sourceUrl: row.source_url,
    hasDraft: row.draft_confidence !== null,
    draftConfidence: row.draft_confidence,
    isSample: row.is_demo === 1,
  };
}

export interface IssueFilters {
  status?: IssueStatus | undefined;
  changeId?: string | undefined;
  contractId?: string | undefined;
  employeeId?: string | undefined;
  openOnly?: boolean | undefined;
}

export async function listIssues(
  organizationId: string,
  filters: IssueFilters = {},
): Promise<IssueSummary[]> {
  const where: string[] = ["i.organization_id = ?"];
  const params: string[] = [organizationId];

  if (filters.status) {
    where.push("i.status = ?");
    params.push(filters.status);
  }
  if (filters.changeId) {
    where.push("i.regulatory_change_id = ?");
    params.push(filters.changeId);
  }
  if (filters.contractId) {
    where.push("i.contract_id = ?");
    params.push(filters.contractId);
  }
  if (filters.employeeId) {
    where.push("i.employee_id = ?");
    params.push(filters.employeeId);
  }
  if (filters.openOnly) {
    where.push("i.status NOT IN ('approved', 'rejected', 'dismissed')");
  }

  return (
    await getDb().all<IssueRow>(
      `SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM}
       WHERE ${where.join(" AND ")}
       ORDER BY CASE WHEN rc.change_kind = 'baseline' THEN 1 ELSE 0 END, rc.effective_date ASC, e.name ASC`,
      params,
    )
  ).map(toSummary);
}

export interface AiDraftView {
  id: string;
  summary: string;
  complianceIssue: string;
  explanation: string;
  recommendedChange: string;
  originalText: string;
  suggestedText: string;
  assumptions: string[];
  provider: string;
  model: string;
  confidence: number;
  reviewRequired: boolean;
  status: string;
  promptVersion: string;
  createdAt: string;
  supersededAt: string | null;
  createdByName: string | null;
  legalCitation: string | null;
  disclaimer: string;
}

interface DraftRow {
  id: string;
  summary: string;
  compliance_issue: string;
  explanation: string;
  recommended_change: string;
  original_text: string;
  suggested_text: string;
  assumptions: string;
  provider: string;
  model: string;
  confidence: number;
  review_required: number;
  status: string;
  prompt_version: string;
  created_at: string;
  superseded_at: string | null;
  created_by_name: string | null;
  legal_citation: string | null;
}

function toDraft(row: DraftRow): AiDraftView {
  let assumptions: string[] = [];
  try {
    const parsed = JSON.parse(row.assumptions) as unknown;
    if (Array.isArray(parsed))
      assumptions = parsed.filter((a): a is string => typeof a === "string");
  } catch {
    assumptions = [];
  }
  return {
    id: row.id,
    summary: row.summary,
    complianceIssue: row.compliance_issue,
    explanation: row.explanation,
    recommendedChange: row.recommended_change,
    originalText: row.original_text,
    suggestedText: row.suggested_text,
    assumptions,
    provider: row.provider,
    model: row.model,
    confidence: row.confidence,
    reviewRequired: row.review_required === 1,
    status: row.status,
    promptVersion: row.prompt_version,
    createdAt: row.created_at,
    supersededAt: row.superseded_at,
    createdByName: row.created_by_name,
    legalCitation: row.legal_citation,
    disclaimer: AI_DISCLAIMER,
  };
}

export interface ReviewView {
  id: string;
  decision: string;
  comment: string | null;
  reviewerName: string;
  reviewerRole: string;
  createdAt: string;
  resultingVersionLabel: string | null;
}

export interface IssueDetail extends IssueSummary {
  clauseBody: string;
  changeDescription: string;
  changeSourceReference: string;
  changeRequirements: string[];
  publicationDate: string;
  currentDraft: AiDraftView | null;
  previousDrafts: AiDraftView[];
  reviews: ReviewView[];
}

export async function getIssueDetail(
  organizationId: string,
  issueId: string,
): Promise<IssueDetail> {
  const db = getDb();
  const row = await db.get<
    IssueRow & {
      section_body: string | null;
      change_description: string;
      change_source: string;
      requirements: string;
      publication_date: string;
    }
  >(
    `SELECT ${ISSUE_DETAIL_COLUMNS} ${ISSUE_FROM}
     WHERE i.id = ? AND i.organization_id = ?`,
    [issueId, organizationId],
  );
  if (!row) throw notFound("Compliance issue");

  const drafts = (
    await db.all<DraftRow>(
      `SELECT d.*, u.name AS created_by_name
       FROM ai_drafts d
       LEFT JOIN users u ON u.id = d.created_by
       WHERE d.compliance_issue_id = ? AND d.organization_id = ?
       ORDER BY d.created_at DESC`,
      [issueId, organizationId],
    )
  ).map(toDraft);

  const reviews = (
    await db.all<{
      id: string;
      decision: string;
      comment: string | null;
      created_at: string;
      reviewer_name: string;
      reviewer_role: string;
      version_label: string | null;
    }>(
      `SELECT r.id, r.decision, r.comment, r.created_at, u.name AS reviewer_name, u.role AS reviewer_role,
              v.label AS version_label
       FROM reviews r
       JOIN users u ON u.id = r.reviewer_id
       LEFT JOIN contract_versions v ON v.id = r.resulting_version_id
       WHERE r.issue_id = ? AND r.organization_id = ?
       ORDER BY r.created_at DESC`,
      [issueId, organizationId],
    )
  ).map((review) => ({
    id: review.id,
    decision: review.decision,
    comment: review.comment,
    reviewerName: review.reviewer_name,
    reviewerRole: review.reviewer_role,
    createdAt: review.created_at,
    resultingVersionLabel: review.version_label,
  }));

  let requirements: string[] = [];
  try {
    const parsed = JSON.parse(row.requirements) as unknown;
    if (Array.isArray(parsed))
      requirements = parsed.filter((r): r is string => typeof r === "string");
  } catch {
    requirements = [];
  }

  const current = drafts.find((draft) => draft.supersededAt === null) ?? drafts[0] ?? null;

  return {
    ...toSummary(row),
    clauseBody: row.section_body ?? row.affected_clause,
    changeDescription: row.change_description,
    changeSourceReference: row.change_source,
    changeRequirements: requirements,
    publicationDate: row.publication_date,
    currentDraft: current,
    previousDrafts: current ? drafts.filter((draft) => draft.id !== current.id) : drafts,
    reviews,
  };
}
