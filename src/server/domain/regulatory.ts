/**
 * Regulatory changes as the organisation sees them.
 *
 * A change is global — the German gazette publishes once — but its *status* is
 * per-organisation, because it depends on how far that organisation has got
 * with the contracts it affects. That derivation happens here, so two customers
 * can be at different points on the same regulation.
 */
import { getDb } from "../db/driver";
import { notFound } from "../core/errors";
import { countryName, getRule } from "../compliance/registry";
import type { ChangeStatus, Severity } from "@/shared/types";

export interface ChangeSummary {
  id: string;
  countryCode: string;
  countryName: string;
  topic: string;
  title: string;
  description: string;
  sourceReference: string;
  sourceName: string;
  publicationDate: string;
  effectiveDate: string;
  detectedAt: string;
  severity: Severity;
  status: ChangeStatus;
  requirements: string[];
  affectedContracts: number;
  affectedEmployees: number;
  openIssues: number;
  resolvedIssues: number;
  contractImpact: "clause_change" | "process_only";
}

interface ChangeRow {
  id: string;
  country_code: string;
  topic: string;
  title: string;
  description: string;
  source_reference: string;
  source_name: string;
  publication_date: string;
  effective_date: string;
  detected_at: string;
  severity: string;
  status: string;
  rule_key: string | null;
  requirements: string;
  total_issues: number;
  actionable_issues: number;
  in_flight_issues: number;
  resolved_issues: number;
  affected_employees: number;
}

function parseRequirements(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function deriveStatus(row: ChangeRow, impact: "clause_change" | "process_only"): ChangeStatus {
  if (impact === "process_only") return "monitoring";
  if (row.total_issues === 0) return "monitoring";
  if (row.actionable_issues > 0) return "action_required";
  if (row.in_flight_issues > 0) return "in_review";
  return "resolved";
}

function toSummary(row: ChangeRow): ChangeSummary {
  const rule = row.rule_key ? getRule(row.rule_key) : undefined;
  const impact = rule?.contractImpact ?? "clause_change";
  return {
    id: row.id,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    topic: row.topic,
    title: row.title,
    description: row.description,
    sourceReference: row.source_reference,
    sourceName: row.source_name,
    publicationDate: row.publication_date,
    effectiveDate: row.effective_date,
    detectedAt: row.detected_at,
    severity: row.severity as Severity,
    status: deriveStatus(row, impact),
    requirements: parseRequirements(row.requirements),
    affectedContracts: row.total_issues,
    affectedEmployees: row.affected_employees,
    openIssues: row.actionable_issues + row.in_flight_issues,
    resolvedIssues: row.resolved_issues,
    contractImpact: impact,
  };
}

/**
 * Issue counts are scoped to the calling organisation, which is what makes the
 * same gazette entry read differently for two customers.
 */
const CHANGE_SELECT = `
  SELECT rc.id, rc.country_code, rc.topic, rc.title, rc.description, rc.source_reference,
         rc.publication_date, rc.effective_date, rc.detected_at, rc.severity, rc.status, rc.rule_key,
         rc.requirements,
         rs.source_name,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.regulatory_change_id = rc.id AND i.organization_id = ?) AS total_issues,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.regulatory_change_id = rc.id AND i.organization_id = ?
              AND i.status IN ('detected', 'draft_generated')) AS actionable_issues,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.regulatory_change_id = rc.id AND i.organization_id = ?
              AND i.status IN ('analyzing', 'in_review')) AS in_flight_issues,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.regulatory_change_id = rc.id AND i.organization_id = ?
              AND i.status IN ('approved', 'rejected', 'dismissed')) AS resolved_issues,
         (SELECT COUNT(DISTINCT i.employee_id) FROM compliance_issues i
            WHERE i.regulatory_change_id = rc.id AND i.organization_id = ?) AS affected_employees
  FROM regulatory_changes rc
  JOIN regulatory_sources rs ON rs.id = rc.source_id`;

function scopeParams(organizationId: string): string[] {
  return [organizationId, organizationId, organizationId, organizationId, organizationId];
}

export interface ChangeFilters {
  status?: ChangeStatus | undefined;
  countryCode?: string | undefined;
  /** Restrict to countries the organisation actually employs in. */
  relevantOnly?: boolean | undefined;
}

export function listChanges(organizationId: string, filters: ChangeFilters = {}): ChangeSummary[] {
  const where: string[] = [];
  const params: string[] = scopeParams(organizationId);

  if (filters.countryCode) {
    where.push("rc.country_code = ?");
    params.push(filters.countryCode);
  }
  if (filters.relevantOnly) {
    where.push(
      "rc.country_code IN (SELECT DISTINCT country_code FROM employees WHERE organization_id = ?)",
    );
    params.push(organizationId);
  }

  const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const rows = getDb().all<ChangeRow>(
    `${CHANGE_SELECT} ${clause} ORDER BY rc.effective_date ASC, rc.publication_date DESC`,
    params,
  );

  const summaries = rows.map(toSummary);
  return filters.status ? summaries.filter((c) => c.status === filters.status) : summaries;
}

export function getChange(organizationId: string, changeId: string): ChangeSummary {
  const row = getDb().get<ChangeRow>(`${CHANGE_SELECT} WHERE rc.id = ?`, [
    ...scopeParams(organizationId),
    changeId,
  ]);
  if (!row) throw notFound("Regulatory change");
  return toSummary(row);
}

export interface SourceSummary {
  id: string;
  countryCode: string;
  countryName: string;
  sourceName: string;
  sourceUrl: string;
  sourceType: string;
  connector: string;
  isActive: boolean;
  lastCheckedAt: string | null;
  lastStatus: string | null;
  changesTracked: number;
}

export function listSources(): SourceSummary[] {
  return getDb()
    .all<{
      id: string;
      country_code: string;
      source_name: string;
      source_url: string;
      source_type: string;
      connector: string;
      is_active: number;
      last_checked_at: string | null;
      last_status: string | null;
      changes_tracked: number;
    }>(
      `SELECT rs.*, (SELECT COUNT(*) FROM regulatory_changes rc WHERE rc.source_id = rs.id) AS changes_tracked
       FROM regulatory_sources rs
       ORDER BY rs.country_code`,
    )
    .map((row) => ({
      id: row.id,
      countryCode: row.country_code,
      countryName: countryName(row.country_code),
      sourceName: row.source_name,
      sourceUrl: row.source_url,
      sourceType: row.source_type,
      connector: row.connector,
      isActive: row.is_active === 1,
      lastCheckedAt: row.last_checked_at,
      lastStatus: row.last_status,
      changesTracked: row.changes_tracked,
    }));
}

export interface MonitoringRunSummary {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  triggeredBy: string | null;
  changesFound: number;
  issuesCreated: number;
}

export function listMonitoringRuns(limit = 10): MonitoringRunSummary[] {
  return getDb()
    .all<{
      id: string;
      started_at: string;
      finished_at: string | null;
      status: string;
      triggered_by: string | null;
      changes_found: number;
      issues_created: number;
    }>(
      `SELECT id, started_at, finished_at, status, triggered_by, changes_found, issues_created
       FROM monitoring_runs ORDER BY started_at DESC LIMIT ?`,
      [Math.min(Math.max(limit, 1), 50)],
    )
    .map((row) => ({
      id: row.id,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
      status: row.status,
      triggeredBy: row.triggered_by,
      changesFound: row.changes_found,
      issuesCreated: row.issues_created,
    }));
}
