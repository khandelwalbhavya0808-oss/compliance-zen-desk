/**
 * Contracts and their versions.
 *
 * The compliance status shown throughout the interface is derived here from the
 * open issues, never stored as a field that can drift: a contract is
 * "action needed" because something is open against it, not because someone set
 * a flag. Version history is append-only — `current_version_id` moves, rows do
 * not change.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { conflict, notFound } from "../core/errors";
import { countryName, isMonitored } from "../compliance/registry";
import { ingestContractVersion, type IngestResult } from "../documents/pipeline";
import { requiresSubdivision, subdivisionName } from "@/shared/jurisdictions";
import type { ComplianceStatus, ContractLifecycle, EmploymentType } from "@/shared/types";

export interface ContractSummary {
  id: string;
  title: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  countryCode: string;
  countryName: string;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  monitored: boolean;
  /** Why the contract is not assessed, when it is not. */
  assessmentGap: string | null;
  entityName: string;
  contractType: string;
  employmentType: EmploymentType;
  lifecycle: ContractLifecycle;
  complianceStatus: ComplianceStatus;
  versionLabel: string | null;
  versionCount: number;
  openIssues: number;
  uploadedAt: string;
  lastReviewedAt: string | null;
  /** Sample data (the guided first run or the demo seed), not a real contract. */
  isSample: boolean;
}

interface ContractRow {
  id: string;
  organization_id: string;
  title: string;
  employee_id: string;
  employee_name: string;
  job_title: string;
  employment_type: string;
  country_code: string;
  subdivision_code: string | null;
  entity_name: string | null;
  contract_type: string;
  status: string;
  version_label: string | null;
  version_count: number;
  uploaded_at: string;
  last_reviewed_at: string | null;
  actionable_issues: number;
  in_flight_issues: number;
  is_demo: number;
}

const SUMMARY_SELECT = `
  SELECT c.id, c.organization_id, c.title, c.employee_id, c.country_code, c.contract_type, c.status,
         c.uploaded_at, c.last_reviewed_at, c.is_demo,
         e.name AS employee_name, e.job_title, e.employment_type, e.subdivision_code,
         ent.name AS entity_name,
         v.label AS version_label,
         (SELECT COUNT(*) FROM contract_versions cv WHERE cv.contract_id = c.id) AS version_count,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.contract_id = c.id AND i.status IN ('detected', 'draft_generated')) AS actionable_issues,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.contract_id = c.id AND i.status IN ('analyzing', 'in_review')) AS in_flight_issues
  FROM contracts c
  JOIN employees e ON e.id = c.employee_id
  LEFT JOIN employment_entities ent ON ent.id = c.entity_id
  LEFT JOIN contract_versions v ON v.id = c.current_version_id`;

/**
 * Why no verified rule can be run against a contract, or `null` when one can.
 * A contract with a gap is "not assessed" — never counted as free of issues.
 */
export function assessmentGap(countryCode: string, subdivisionCode: string | null): string | null {
  if (!isMonitored(countryCode)) return "No rule pack covers this country yet.";
  if (requiresSubdivision(countryCode) && !subdivisionCode) {
    return "The employee's state or nation is not recorded, so jurisdiction-specific rules cannot be applied.";
  }
  return null;
}

export function deriveComplianceStatus(row: {
  status: string;
  actionable_issues: number;
  in_flight_issues: number;
  country_code?: string | undefined;
  subdivision_code?: string | null | undefined;
}): ComplianceStatus {
  if (row.status === "draft") return "draft";
  // An archived contract belongs to someone who has left; it is no longer
  // assessed and must never read as free of issues.
  if (row.status === "archived") return "archived";
  if (row.actionable_issues > 0) return "action_needed";
  if (row.in_flight_issues > 0) return "in_review";
  if (
    row.country_code !== undefined &&
    assessmentGap(row.country_code, row.subdivision_code ?? null)
  ) {
    return "not_assessed";
  }
  return "compliant";
}

function toSummary(row: ContractRow): ContractSummary {
  return {
    id: row.id,
    title: row.title,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    jobTitle: row.job_title,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    subdivisionCode: row.subdivision_code,
    subdivisionName: subdivisionName(row.subdivision_code),
    monitored: isMonitored(row.country_code),
    assessmentGap: assessmentGap(row.country_code, row.subdivision_code),
    entityName: row.entity_name ?? "—",
    contractType: row.contract_type,
    employmentType: row.employment_type as EmploymentType,
    lifecycle: row.status as ContractLifecycle,
    complianceStatus: deriveComplianceStatus(row),
    versionLabel: row.version_label,
    versionCount: row.version_count,
    openIssues: row.actionable_issues + row.in_flight_issues,
    uploadedAt: row.uploaded_at,
    lastReviewedAt: row.last_reviewed_at,
    isSample: row.is_demo === 1,
  };
}

export interface ContractFilters {
  search?: string | undefined;
  countryCode?: string | undefined;
  status?: ComplianceStatus | undefined;
  employeeId?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export async function listContracts(organizationId: string, filters: ContractFilters = {}) {
  const where: string[] = ["c.organization_id = ?"];
  const params: (string | number)[] = [organizationId];

  if (filters.countryCode) {
    where.push("c.country_code = ?");
    params.push(filters.countryCode);
  }
  if (filters.employeeId) {
    where.push("c.employee_id = ?");
    params.push(filters.employeeId);
  }
  if (filters.search) {
    where.push(
      "(LOWER(e.name) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(ent.name) LIKE ? OR c.id = ?)",
    );
    const like = `%${filters.search.toLowerCase()}%`;
    params.push(like, like, like, filters.search);
  }

  const rows = await getDb().all<ContractRow>(
    `${SUMMARY_SELECT} WHERE ${where.join(" AND ")} ORDER BY e.name`,
    params,
  );

  let summaries = rows.map(toSummary);
  // The status filter is applied after derivation: it is computed, not stored.
  if (filters.status) summaries = summaries.filter((c) => c.complianceStatus === filters.status);

  const total = summaries.length;
  const offset = Math.max(filters.offset ?? 0, 0);
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 200);

  return { contracts: summaries.slice(offset, offset + limit), total, limit, offset };
}

export async function getContractSummary(
  organizationId: string,
  contractId: string,
): Promise<ContractSummary> {
  const row = await getDb().get<ContractRow>(
    `${SUMMARY_SELECT} WHERE c.id = ? AND c.organization_id = ?`,
    [contractId, organizationId],
  );
  if (!row) throw notFound("Contract");
  return toSummary(row);
}

export interface ContractVersionSummary {
  id: string;
  label: string;
  versionNumber: number;
  note: string | null;
  origin: string;
  createdAt: string;
  createdByName: string | null;
  documentId: string | null;
  isCurrent: boolean;
  characters: number;
}

export async function listContractVersions(
  organizationId: string,
  contractId: string,
): Promise<ContractVersionSummary[]> {
  const current = await getDb().get<{ current_version_id: string | null }>(
    "SELECT current_version_id FROM contracts WHERE id = ? AND organization_id = ?",
    [contractId, organizationId],
  );
  if (!current) throw notFound("Contract");

  const rows = await getDb().all<{
    id: string;
    label: string;
    version_number: number;
    note: string | null;
    origin: string;
    created_at: string;
    created_by_name: string | null;
    document_id: string | null;
    characters: number;
  }>(
    `SELECT v.id, v.label, v.version_number, v.note, v.origin, v.created_at, v.document_id,
            LENGTH(v.extracted_text) AS characters,
            u.name AS created_by_name
     FROM contract_versions v
     LEFT JOIN users u ON u.id = v.created_by
     WHERE v.contract_id = ? AND v.organization_id = ?
     ORDER BY v.version_number DESC`,
    [contractId, organizationId],
  );

  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    versionNumber: row.version_number,
    note: row.note,
    origin: row.origin,
    createdAt: row.created_at,
    createdByName: row.created_by_name,
    documentId: row.document_id,
    isCurrent: row.id === current.current_version_id,
    characters: row.characters,
  }));
}

export interface ContractSection {
  id: string;
  category: string;
  heading: string;
  body: string;
  ordinal: number;
  confidence: number;
}

export async function listSections(
  organizationId: string,
  versionId: string,
): Promise<ContractSection[]> {
  return (
    await getDb().all<{
      id: string;
      category: string;
      heading: string;
      body: string;
      ordinal: number;
      confidence: number;
    }>(
      `SELECT id, category, heading, body, ordinal, confidence
       FROM contract_sections WHERE contract_version_id = ? AND organization_id = ?
       ORDER BY ordinal`,
      [versionId, organizationId],
    )
  ).map((row) => ({
    id: row.id,
    category: row.category,
    heading: row.heading,
    body: row.body,
    ordinal: row.ordinal,
    confidence: row.confidence,
  }));
}

export async function getVersionText(organizationId: string, versionId: string): Promise<string> {
  const row = await getDb().get<{ extracted_text: string }>(
    "SELECT extracted_text FROM contract_versions WHERE id = ? AND organization_id = ?",
    [versionId, organizationId],
  );
  if (!row) throw notFound("Contract version");
  return row.extracted_text;
}

export interface CreateContractInput {
  organizationId: string;
  userId: string;
  employeeId: string;
  title: string;
  contractType: string;
  weeklyHours: number | null;
  termMonths: number | null;
  governingLaw: string | null;
  note: string;
  file?: { filename: string; bytes: Uint8Array };
  text?: string;
}

export interface CreateContractResult {
  contractId: string;
  ingest: IngestResult;
}

/**
 * Creates the contract record, then runs the document pipeline for its first
 * version. The contract's country and entity are inherited from the employee —
 * jurisdiction is a property of employment, not something an uploader types in.
 */
export async function createContractWithVersion(
  input: CreateContractInput,
): Promise<CreateContractResult> {
  const db = getDb();
  const employee = await db.get<{
    id: string;
    organization_id: string;
    country_code: string;
    entity_id: string | null;
    name: string;
  }>(
    "SELECT id, organization_id, country_code, entity_id, name FROM employees WHERE id = ? AND organization_id = ?",
    [input.employeeId, input.organizationId],
  );
  if (!employee) throw notFound("Employee");

  const existing = await db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM contracts WHERE employee_id = ? AND status = 'active'",
    [input.employeeId],
  );
  if ((existing?.count ?? 0) > 0) {
    throw conflict(
      `${employee.name} already has an active contract. Upload a new version on that contract instead.`,
    );
  }

  const contractId = newId("con");
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO contracts
       (id, organization_id, employee_id, entity_id, title, country_code, contract_type, status,
        governing_law, weekly_hours, term_months, uploaded_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?)`,
    [
      contractId,
      input.organizationId,
      input.employeeId,
      employee.entity_id,
      input.title,
      employee.country_code,
      input.contractType,
      input.governingLaw,
      input.weeklyHours,
      input.termMonths,
      now,
      now,
      now,
    ],
  );

  let ingest: IngestResult;
  try {
    ingest = await ingestContractVersion({
      organizationId: input.organizationId,
      userId: input.userId,
      contractId,
      note: input.note,
      origin: "upload",
      ...(input.file ? { file: input.file } : {}),
      ...(input.text ? { text: input.text } : {}),
    });
  } catch (error) {
    // The file could not be read. Remove the empty draft so the employee can
    // be offered again for upload; the stored original stays as evidence.
    await db.run(
      `DELETE FROM contracts
       WHERE id = ? AND status = 'draft' AND current_version_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM contract_versions v WHERE v.contract_id = contracts.id)`,
      [contractId],
    );
    throw error;
  }

  return { contractId, ingest };
}
