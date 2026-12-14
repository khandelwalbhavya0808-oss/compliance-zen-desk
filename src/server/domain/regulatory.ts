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
import { subdivisionName } from "@/shared/jurisdictions";
import { SOURCE_STATUS_LABELS } from "@/shared/jurisdictions";
import type {
  AuthorityType,
  ChangeKind,
  InstrumentType,
  SourceStatus,
  JurisdictionLevel,
  RetrievalMethod,
  SourceVerification,
  VerificationStatus,
} from "@/shared/jurisdictions";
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
  /** `null` for a provision already in force — it was recorded, not published. */
  publicationDate: string | null;
  /** `null` when the source gives no date or the commencement was not verified. */
  effectiveDate: string | null;
  /** True for provisions in force and for changes whose effective date has passed. */
  inForce: boolean;
  detectedAt: string;
  changeKind: ChangeKind;
  verificationStatus: VerificationStatus;
  verifiedAt: string | null;
  provision: string | null;
  sourceUrl: string | null;
  jurisdictionLevel: JurisdictionLevel | null;
  /** ISO 3166-2 codes the record is limited to; `null` for the whole country. */
  subdivisionScope: string[] | null;
  /** "England, Wales, Scotland" — or the country name when unrestricted. */
  scopeLabel: string;
  instrumentType: InstrumentType | null;
  /** CELEX, BOE-A, BWBR, Federal Register citation, ELI … */
  officialIdentifier: string | null;
  /** An existing rule this record concerns. It never triggers an assessment. */
  relatedRuleKey: string | null;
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
  effective_date_known: number;
  detected_at: string;
  severity: string;
  status: string;
  rule_key: string | null;
  requirements: string;
  change_kind: string;
  verification_status: string;
  verified_at: string | null;
  provision: string | null;
  source_url: string | null;
  jurisdiction_level: string | null;
  subdivision_scope: string | null;
  instrument_type: string | null;
  official_identifier: string | null;
  related_rule_key: string | null;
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

function deriveStatus(
  row: ChangeRow,
  impact: "clause_change" | "process_only",
  hasRule: boolean,
): ChangeStatus {
  if (!hasRule || impact === "process_only") return "monitoring";
  if (row.total_issues === 0) return "monitoring";
  if (row.actionable_issues > 0) return "action_required";
  if (row.in_flight_issues > 0) return "in_review";
  return "resolved";
}

function toSummary(row: ChangeRow): ChangeSummary {
  const rule = row.rule_key ? getRule(row.rule_key) : undefined;
  const impact = rule?.contractImpact ?? "clause_change";
  const baseline = row.change_kind === "baseline";
  const effectiveDate = row.effective_date_known === 1 ? row.effective_date : null;
  const scope = parseRequirements(row.subdivision_scope ?? "null");
  const subdivisionScope = row.subdivision_scope ? scope : null;
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: row.id,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    topic: row.topic,
    title: row.title,
    description: row.description,
    sourceReference: row.source_reference,
    sourceName: row.source_name,
    publicationDate: baseline ? null : row.publication_date,
    effectiveDate,
    inForce: baseline || (effectiveDate !== null && effectiveDate <= today),
    detectedAt: row.detected_at,
    changeKind: row.change_kind as ChangeKind,
    verificationStatus: row.verification_status as VerificationStatus,
    verifiedAt: row.verified_at,
    provision: row.provision,
    sourceUrl: row.source_url,
    jurisdictionLevel: row.jurisdiction_level as JurisdictionLevel | null,
    subdivisionScope,
    scopeLabel: subdivisionScope
      ? subdivisionScope.map((code) => subdivisionName(code) ?? code).join(", ")
      : countryName(row.country_code),
    instrumentType: row.instrument_type as InstrumentType | null,
    officialIdentifier: row.official_identifier,
    relatedRuleKey: row.related_rule_key,
    severity: row.severity as Severity,
    status: deriveStatus(row, impact, Boolean(rule)),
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
         rc.publication_date, rc.effective_date, rc.effective_date_known, rc.detected_at, rc.severity,
         rc.status, rc.rule_key, rc.requirements, rc.change_kind, rc.verification_status, rc.verified_at,
         rc.provision, rc.source_url, rc.jurisdiction_level, rc.subdivision_scope,
         rc.instrument_type, rc.official_identifier, rc.related_rule_key,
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

export async function listChanges(
  organizationId: string,
  filters: ChangeFilters = {},
): Promise<ChangeSummary[]> {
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
  const rows = await getDb().all<ChangeRow>(
    `${CHANGE_SELECT} ${clause}
     ORDER BY CASE WHEN rc.change_kind = 'baseline' THEN 1 ELSE 0 END, rc.effective_date ASC,
              rc.publication_date DESC`,
    params,
  );

  const summaries = rows.map(toSummary);
  return filters.status ? summaries.filter((c) => c.status === filters.status) : summaries;
}

export async function getChange(organizationId: string, changeId: string): Promise<ChangeSummary> {
  const row = await getDb().get<ChangeRow>(`${CHANGE_SELECT} WHERE rc.id = ?`, [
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
  subdivisionCode: string | null;
  subdivisionName: string | null;
  sourceName: string;
  sourceUrl: string;
  sourceType: string;
  connector: string;
  isActive: boolean;
  jurisdictionLevel: JurisdictionLevel | null;
  authorityType: AuthorityType | null;
  legalCategories: string[];
  retrievalMethod: RetrievalMethod | null;
  /** automated | manual | sample_feed */
  monitoringStatus: string | null;
  accessNotes: string | null;
  lastCheckedAt: string | null;
  /** ok | error | manual_review | null (never checked) */
  lastStatus: string | null;
  lastSuccessAt: string | null;
  lastChangeAt: string | null;
  lastVerifiedAt: string | null;
  verificationStatus: SourceVerification | null;
  lastError: string | null;
  changesTracked: number;
  documentsTracked: number;
  language: string | null;
  /** Intended interval between automated checks; informational (no scheduler yet). */
  checkIntervalHours: number | null;
  /** An official API that exists but is not integrated yet. */
  availableApi: string | null;
  /** Derived from what has actually happened to the source, never from registration alone. */
  sourceStatus: SourceStatus;
  sourceStatusLabel: string;
}

/**
 * Registered is not operational. A source counts as "monitoring operational"
 * only after an automated check has succeeded and the latest one did not fail.
 */
export function deriveSourceStatus(row: {
  is_active: number;
  monitoring_status: string | null;
  verification_status: string | null;
  last_status: string | null;
  last_success_at: string | null;
}): SourceStatus {
  if (row.is_active !== 1) return "inactive";
  if (row.monitoring_status === "sample_feed") return "sample_feed";
  if (row.last_status === "error") return "temporarily_unavailable";
  if (!row.verification_status || row.verification_status === "unverified") {
    return "requires_manual_verification";
  }
  if (row.monitoring_status === "manual") return "manual_review";
  if (row.monitoring_status === "automated") {
    return row.last_success_at ? "monitoring_operational" : "verified";
  }
  return "registered";
}

function parseConfig(raw: string | null): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function listSources(): Promise<SourceSummary[]> {
  return (
    await getDb().all<{
      id: string;
      country_code: string;
      subdivision_code: string | null;
      source_name: string;
      source_url: string;
      source_type: string;
      connector: string;
      is_active: number;
      jurisdiction_level: string | null;
      authority_type: string | null;
      legal_categories: string;
      retrieval_method: string | null;
      monitoring_status: string | null;
      access_notes: string | null;
      last_checked_at: string | null;
      last_status: string | null;
      last_success_at: string | null;
      last_change_at: string | null;
      last_verified_at: string | null;
      verification_status: string | null;
      last_error: string | null;
      changes_tracked: number;
      documents_tracked: number;
      language: string | null;
      check_interval_hours: number | null;
      config: string | null;
    }>(
      `SELECT rs.*,
              (SELECT COUNT(*) FROM regulatory_changes rc WHERE rc.source_id = rs.id) AS changes_tracked,
              (SELECT COUNT(*) FROM source_documents sd WHERE sd.source_id = rs.id) AS documents_tracked
       FROM regulatory_sources rs
       ORDER BY rs.country_code, CASE rs.jurisdiction_level WHEN 'state' THEN 1 WHEN 'nation' THEN 1 ELSE 0 END,
                rs.source_name`,
    )
  ).map((row) => ({
    id: row.id,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    subdivisionCode: row.subdivision_code,
    subdivisionName: subdivisionName(row.subdivision_code),
    sourceName: row.source_name,
    sourceUrl: row.source_url,
    sourceType: row.source_type,
    connector: row.connector,
    isActive: row.is_active === 1,
    jurisdictionLevel: row.jurisdiction_level as JurisdictionLevel | null,
    authorityType: row.authority_type as AuthorityType | null,
    legalCategories: parseRequirements(row.legal_categories),
    retrievalMethod: row.retrieval_method as RetrievalMethod | null,
    monitoringStatus: row.monitoring_status,
    accessNotes: row.access_notes,
    lastCheckedAt: row.last_checked_at,
    lastStatus: row.last_status,
    lastSuccessAt: row.last_success_at,
    lastChangeAt: row.last_change_at,
    lastVerifiedAt: row.last_verified_at,
    verificationStatus: row.verification_status as SourceVerification | null,
    lastError: row.last_error,
    changesTracked: row.changes_tracked,
    documentsTracked: row.documents_tracked,
    language: row.language,
    checkIntervalHours: row.check_interval_hours,
    availableApi: (() => {
      const api = parseConfig(row.config)["availableApi"];
      return typeof api === "string" ? api : null;
    })(),
    sourceStatus: deriveSourceStatus(row),
    sourceStatusLabel: SOURCE_STATUS_LABELS[deriveSourceStatus(row)],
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
  sourcesFailed: number;
  error: string | null;
}

export async function listMonitoringRuns(limit = 10): Promise<MonitoringRunSummary[]> {
  return (
    await getDb().all<{
      id: string;
      started_at: string;
      finished_at: string | null;
      status: string;
      triggered_by: string | null;
      changes_found: number;
      issues_created: number;
      sources_failed: number;
      error: string | null;
    }>(
      `SELECT id, started_at, finished_at, status, triggered_by, changes_found, issues_created,
              sources_failed, error
       FROM monitoring_runs ORDER BY started_at DESC LIMIT ?`,
      [Math.min(Math.max(limit, 1), 50)],
    )
  ).map((row) => ({
    id: row.id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    status: row.status,
    triggeredBy: row.triggered_by,
    changesFound: row.changes_found,
    issuesCreated: row.issues_created,
    sourcesFailed: row.sources_failed,
    error: row.error,
  }));
}
