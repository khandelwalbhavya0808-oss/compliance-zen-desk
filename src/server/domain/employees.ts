/**
 * Employees.
 *
 * Only the fields a compliance decision depends on are stored: where someone
 * works, under which entity, on what kind of contract. No pay data, no personal
 * identifiers beyond a name and a work role — a regulation is applied to an
 * employment relationship, not to a person's file.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { AppError, notFound } from "../core/errors";
import { parseDate } from "../compliance/rules";
import { getDocumentStore } from "../documents/storage";
import type { RequestContext } from "../auth/context";
import { auditAs } from "./audit";
import { countryName, isMonitored } from "../compliance/registry";
import { assessmentGap, deriveComplianceStatus } from "./contracts";
import {
  isValidSubdivision,
  requiresSubdivision,
  subdivisionName,
  SUBDIVISION_LABELS,
} from "@/shared/jurisdictions";
import type { ComplianceStatus, EmploymentType } from "@/shared/types";

export interface EmployeeSummary {
  id: string;
  name: string;
  jobTitle: string;
  countryCode: string;
  countryName: string;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  monitored: boolean;
  assessmentGap: string | null;
  entityId: string | null;
  entityName: string;
  employmentType: EmploymentType;
  status: string;
  startDate: string | null;
  /** Date employment ended, for someone marked as left. */
  leftOn: string | null;
  contractId: string | null;
  contractType: string | null;
  complianceStatus: ComplianceStatus;
  openIssues: number;
  /** Sample data (the guided first run or the demo seed), not a real person. */
  isSample: boolean;
}

interface EmployeeRow {
  id: string;
  organization_id: string;
  name: string;
  job_title: string;
  country_code: string;
  subdivision_code: string | null;
  entity_id: string | null;
  entity_name: string | null;
  employment_type: string;
  status: string;
  start_date: string | null;
  left_on: string | null;
  contract_id: string | null;
  contract_type: string | null;
  contract_status: string | null;
  actionable_issues: number;
  in_flight_issues: number;
  is_demo: number;
}

const EMPLOYEE_SELECT = `
  SELECT e.id, e.organization_id, e.name, e.job_title, e.country_code, e.subdivision_code, e.entity_id,
         e.employment_type,
         e.status, e.start_date, e.left_on, e.is_demo,
         ent.name AS entity_name,
         c.id AS contract_id, c.contract_type, c.status AS contract_status,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.employee_id = e.id AND i.status IN ('detected', 'draft_generated')) AS actionable_issues,
         (SELECT COUNT(*) FROM compliance_issues i
            WHERE i.employee_id = e.id AND i.status IN ('analyzing', 'in_review')) AS in_flight_issues
  FROM employees e
  LEFT JOIN employment_entities ent ON ent.id = e.entity_id
  LEFT JOIN contracts c ON c.employee_id = e.id AND c.status != 'archived'`;

function toSummary(row: EmployeeRow): EmployeeSummary {
  return {
    id: row.id,
    name: row.name,
    jobTitle: row.job_title,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    subdivisionCode: row.subdivision_code,
    subdivisionName: subdivisionName(row.subdivision_code),
    monitored: isMonitored(row.country_code),
    assessmentGap: assessmentGap(row.country_code, row.subdivision_code),
    entityId: row.entity_id,
    entityName: row.entity_name ?? "—",
    employmentType: row.employment_type as EmploymentType,
    status: row.status,
    startDate: row.start_date,
    leftOn: row.left_on,
    contractId: row.contract_id,
    contractType: row.contract_type,
    complianceStatus:
      row.status === "left"
        ? "archived"
        : row.contract_id
          ? deriveComplianceStatus({
              status: row.contract_status ?? "active",
              actionable_issues: row.actionable_issues,
              in_flight_issues: row.in_flight_issues,
              country_code: row.country_code,
              subdivision_code: row.subdivision_code,
            })
          : "draft",
    openIssues: row.actionable_issues + row.in_flight_issues,
    isSample: row.is_demo === 1,
  };
}

export async function listEmployees(
  organizationId: string,
  filters: {
    search?: string | undefined;
    countryCode?: string | undefined;
    subdivisionCode?: string | undefined;
    /** People who have left are hidden unless asked for. */
    includeLeft?: boolean | undefined;
  } = {},
): Promise<EmployeeSummary[]> {
  const where: string[] = ["e.organization_id = ?"];
  const params: string[] = [organizationId];

  if (!filters.includeLeft) where.push("e.status != 'left'");

  if (filters.countryCode) {
    where.push("e.country_code = ?");
    params.push(filters.countryCode);
  }
  if (filters.subdivisionCode) {
    where.push("e.subdivision_code = ?");
    params.push(filters.subdivisionCode);
  }
  if (filters.search) {
    where.push("(LOWER(e.name) LIKE ? OR LOWER(e.job_title) LIKE ? OR LOWER(ent.name) LIKE ?)");
    const like = `%${filters.search.toLowerCase()}%`;
    params.push(like, like, like);
  }

  return (
    await getDb().all<EmployeeRow>(
      `${EMPLOYEE_SELECT} WHERE ${where.join(" AND ")} ORDER BY e.name`,
      params,
    )
  ).map(toSummary);
}

export async function getEmployee(
  organizationId: string,
  employeeId: string,
): Promise<EmployeeSummary> {
  const row = await getDb().get<EmployeeRow>(
    `${EMPLOYEE_SELECT} WHERE e.id = ? AND e.organization_id = ?`,
    [employeeId, organizationId],
  );
  if (!row) throw notFound("Employee");
  return toSummary(row);
}

export interface CreateEmployeeInput {
  organizationId: string;
  name: string;
  jobTitle: string;
  countryCode: string;
  subdivisionCode?: string | null | undefined;
  entityId: string | null;
  employmentType: EmploymentType;
  startDate: string | null;
  /** Stable key for imports and the idempotent seed. */
  externalRef?: string | null | undefined;
}

export async function createEmployee(input: CreateEmployeeInput): Promise<string> {
  const db = getDb();

  const country = await db.get<{ code: string }>(
    "SELECT code FROM countries WHERE code = ? AND is_supranational = 0",
    [input.countryCode],
  );
  if (!country) {
    throw new AppError("validation_failed", "That country is not in the supported list.", {
      fields: [{ path: "countryCode", message: "Unknown country" }],
    });
  }

  const subdivisionCode = input.subdivisionCode ?? null;
  if (requiresSubdivision(input.countryCode)) {
    if (!subdivisionCode || !isValidSubdivision(input.countryCode, subdivisionCode)) {
      const label = SUBDIVISION_LABELS[input.countryCode] ?? "Subdivision";
      throw new AppError(
        "validation_failed",
        `Select the ${label.toLowerCase()} the employee works in. Employment law in this country differs by location.`,
        { fields: [{ path: "subdivisionCode", message: `Select a ${label.toLowerCase()}` }] },
      );
    }
  } else if (subdivisionCode) {
    throw new AppError("validation_failed", "This country is not assessed by subdivision.", {
      fields: [{ path: "subdivisionCode", message: "Not applicable for this country" }],
    });
  }

  if (input.entityId) {
    const entity = await db.get<{ id: string; country_code: string }>(
      "SELECT id, country_code FROM employment_entities WHERE id = ? AND organization_id = ?",
      [input.entityId, input.organizationId],
    );
    if (!entity) {
      throw new AppError(
        "validation_failed",
        "That employment entity does not belong to your organisation.",
        {
          fields: [{ path: "entityId", message: "Unknown entity" }],
        },
      );
    }
  }

  const id = newId("emp");
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO employees
       (id, organization_id, entity_id, name, job_title, country_code, subdivision_code, employment_type,
        status, start_date, external_ref, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
    [
      id,
      input.organizationId,
      input.entityId,
      input.name,
      input.jobTitle,
      input.countryCode,
      subdivisionCode,
      input.employmentType,
      input.startDate,
      input.externalRef ?? null,
      now,
      now,
    ],
  );
  return id;
}

export interface EntitySummary {
  id: string;
  name: string;
  countryCode: string;
  countryName: string;
  employeeCount: number;
}

export async function listEntities(organizationId: string): Promise<EntitySummary[]> {
  return (
    await getDb().all<{ id: string; name: string; country_code: string; employee_count: number }>(
      `SELECT ent.id, ent.name, ent.country_code,
              (SELECT COUNT(*) FROM employees e WHERE e.entity_id = ent.id AND e.status = 'active') AS employee_count
       FROM employment_entities ent
       WHERE ent.organization_id = ?
       ORDER BY ent.name`,
      [organizationId],
    )
  ).map((row) => ({
    id: row.id,
    name: row.name,
    countryCode: row.country_code,
    countryName: countryName(row.country_code),
    employeeCount: row.employee_count,
  }));
}

/* ------------------------------------------------------------ leaving --- */

interface LifecycleRow {
  id: string;
  organization_id: string;
  name: string;
  status: string;
  start_date: string | null;
  left_recorded_at: string | null;
}

async function loadForLifecycle(
  context: RequestContext,
  employeeId: string,
): Promise<LifecycleRow> {
  const row = await getDb().get<LifecycleRow>(
    `SELECT id, organization_id, name, status, start_date, left_recorded_at
     FROM employees WHERE id = ?`,
    [employeeId],
  );
  return context.assertOwned(row, "Employee");
}

export interface LeaveResult {
  contractsArchived: number;
  issuesClosed: number;
}

/**
 * Records that someone has left. Nothing is deleted: the contract is archived
 * (kept, no longer assessed), open issues are closed with the leave as the
 * reason, and the person drops out of every active count, check and form.
 */
export async function markEmployeeLeft(
  context: RequestContext,
  employeeId: string,
  input: { leftOn: string; reason?: string | null | undefined },
): Promise<LeaveResult> {
  context.require("employees:write");
  const employee = await loadForLifecycle(context, employeeId);
  if (employee.status === "left") {
    throw new AppError("conflict", `${employee.name} is already marked as having left.`);
  }
  const leftOn = parseDate(input.leftOn);
  if (!leftOn || !/^\d{4}-\d{2}-\d{2}$/.test(input.leftOn)) {
    throw new AppError("validation_failed", "Enter the date employment ended.", {
      fields: [{ path: "leftOn", message: "Enter a valid date" }],
    });
  }
  const started = parseDate(employee.start_date);
  if (started && leftOn.getTime() < started.getTime()) {
    throw new AppError("validation_failed", "The leaving date is before the start date.", {
      fields: [{ path: "leftOn", message: "Must be on or after the start date" }],
    });
  }

  const db = getDb();
  const recordedAt = new Date().toISOString();
  return db.transaction(async () => {
    await db.run(
      `UPDATE employees SET status = 'left', left_on = ?, left_recorded_at = ?, updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      [input.leftOn, recordedAt, recordedAt, employeeId, context.organizationId],
    );
    const archived = await db.run(
      `UPDATE contracts SET status = 'archived', updated_at = ?
       WHERE employee_id = ? AND organization_id = ? AND status != 'archived'`,
      [recordedAt, employeeId, context.organizationId],
    );
    // Closed with the leave's own timestamp, so a reinstatement can reopen
    // exactly these.
    const closed = await db.run(
      `UPDATE compliance_issues SET status = 'dismissed', closed_at = ?, updated_at = ?
       WHERE employee_id = ? AND organization_id = ?
         AND status NOT IN ('approved', 'rejected', 'dismissed')`,
      [recordedAt, recordedAt, employeeId, context.organizationId],
    );

    await auditAs(context, {
      action: "Marked employee as left",
      entityType: "employee",
      entityId: employeeId,
      summary: `${employee.name} — left on ${input.leftOn}`,
      metadata: { contractsArchived: archived.changes, issuesClosed: closed.changes },
      reason: input.reason?.trim() || `Employee left on ${input.leftOn}`,
    });

    return { contractsArchived: archived.changes, issuesClosed: closed.changes };
  });
}

export interface ReinstateResult {
  contractsRestored: number;
  issuesReopened: number;
}

/**
 * Undoes a leave recorded by mistake: the person is active again, the
 * contract the leave archived is restored, and only the issues that leave
 * closed are reopened — issues someone dismissed for other reasons stay closed.
 */
export async function reinstateEmployee(
  context: RequestContext,
  employeeId: string,
): Promise<ReinstateResult> {
  context.require("employees:write");
  const employee = await loadForLifecycle(context, employeeId);
  if (employee.status !== "left" || !employee.left_recorded_at) {
    throw new AppError("conflict", `${employee.name} has not been marked as having left.`);
  }

  const db = getDb();
  const now = new Date().toISOString();
  const leftAt = employee.left_recorded_at;
  return db.transaction(async () => {
    await db.run(
      `UPDATE employees SET status = 'active', left_on = NULL, left_recorded_at = NULL, updated_at = ?
       WHERE id = ? AND organization_id = ?`,
      [now, employeeId, context.organizationId],
    );
    const restored = await db.run(
      `UPDATE contracts SET status = 'active', updated_at = ?
       WHERE employee_id = ? AND organization_id = ? AND status = 'archived'
         AND updated_at = ? AND current_version_id IS NOT NULL`,
      [now, employeeId, context.organizationId, leftAt],
    );
    const reopened = await db.run(
      `UPDATE compliance_issues
       SET status = CASE
             WHEN EXISTS (SELECT 1 FROM ai_drafts d
                          WHERE d.compliance_issue_id = compliance_issues.id AND d.superseded_at IS NULL)
             THEN 'draft_generated' ELSE 'detected' END,
           closed_at = NULL, updated_at = ?
       WHERE employee_id = ? AND organization_id = ? AND status = 'dismissed' AND closed_at = ?`,
      [now, employeeId, context.organizationId, leftAt],
    );

    await auditAs(context, {
      action: "Reinstated employee",
      entityType: "employee",
      entityId: employeeId,
      summary: employee.name,
      metadata: { contractsRestored: restored.changes, issuesReopened: reopened.changes },
      reason: "Leave recorded in error",
    });

    return { contractsRestored: restored.changes, issuesReopened: reopened.changes };
  });
}

function placeholders(count: number): string {
  return new Array<string>(count).fill("?").join(", ");
}

/**
 * Permanently removes an employee added by mistake, with their contracts,
 * versions, issues, drafts, reviews, notifications and stored files. Owners
 * and admins only, and the name must be typed to confirm. The audit log keeps
 * a record that the deletion happened and who did it.
 */
export async function deleteEmployeePermanently(
  context: RequestContext,
  employeeId: string,
  confirmName: string,
  reason?: string | null,
): Promise<{ contractsDeleted: number; filesDeleted: number }> {
  context.require("employees:delete");
  const employee = await loadForLifecycle(context, employeeId);
  if (confirmName.trim() !== employee.name.trim()) {
    throw new AppError("validation_failed", "Type the employee's full name exactly to confirm.", {
      fields: [{ path: "confirmName", message: "Does not match the employee's name" }],
    });
  }

  return eraseEmployeeRecords(context, employee, {
    action: "Deleted employee record",
    reason: reason?.trim() || "Record added by mistake",
  });
}

/**
 * The deletion itself, shared by permanent deletion and by removing the guided
 * first run's sample record. Callers check permission and ownership first.
 * Cascades from the employee to contracts, versions, sections, issues, drafts
 * and reviews; deletes notifications and stored files; writes one audit entry.
 * The audit log itself is never touched.
 */
export async function eraseEmployeeRecords(
  context: RequestContext,
  employee: { id: string; name: string },
  audit: { action: string; reason: string },
): Promise<{ contractsDeleted: number; filesDeleted: number }> {
  const employeeId = employee.id;
  const db = getDb();
  const organizationId = context.organizationId;
  const contractIds = (
    await db.all<{ id: string }>(
      "SELECT id FROM contracts WHERE employee_id = ? AND organization_id = ?",
      [employeeId, organizationId],
    )
  ).map((row) => row.id);
  const issueIds = (
    await db.all<{ id: string }>(
      "SELECT id FROM compliance_issues WHERE employee_id = ? AND organization_id = ?",
      [employeeId, organizationId],
    )
  ).map((row) => row.id);
  const documents =
    contractIds.length === 0
      ? []
      : await db.all<{ id: string; storage_key: string }>(
          `SELECT DISTINCT d.id, d.storage_key
           FROM documents d
           JOIN contract_versions v ON v.document_id = d.id
           WHERE d.organization_id = ? AND v.contract_id IN (${placeholders(contractIds.length)})`,
          [organizationId, ...contractIds],
        );

  await db.transaction(async () => {
    const related = [employeeId, ...contractIds, ...issueIds];
    await db.run(
      `DELETE FROM notifications
       WHERE organization_id = ? AND entity_id IN (${placeholders(related.length)})`,
      [organizationId, ...related],
    );
    // The foreign keys cascade from the employee to contracts, versions,
    // sections, issues, drafts and reviews.
    await db.run("DELETE FROM employees WHERE id = ? AND organization_id = ?", [
      employeeId,
      organizationId,
    ]);
    if (documents.length > 0) {
      await db.run(
        `DELETE FROM documents
         WHERE organization_id = ? AND id IN (${placeholders(documents.length)})`,
        [organizationId, ...documents.map((document) => document.id)],
      );
    }
    await auditAs(context, {
      action: audit.action,
      entityType: "employee",
      entityId: employeeId,
      summary: employee.name,
      metadata: { contractsDeleted: contractIds.length, filesDeleted: documents.length },
      reason: audit.reason,
    });
  });

  // Stored files go after the records are gone. A failure leaves only an
  // unreferenced ciphertext object, which is logged rather than undoing the
  // deletion the user asked for.
  let filesDeleted = 0;
  for (const document of documents) {
    try {
      await getDocumentStore().delete(document.storage_key);
      filesDeleted += 1;
    } catch {
      logger.warn("employees.file_delete_failed", { documentId: document.id });
    }
  }

  return { contractsDeleted: contractIds.length, filesDeleted };
}
