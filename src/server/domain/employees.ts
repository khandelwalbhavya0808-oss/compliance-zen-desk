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
import { AppError, notFound } from "../core/errors";
import { countryName, isMonitored } from "../compliance/registry";
import { deriveComplianceStatus } from "./contracts";
import type { ComplianceStatus, EmploymentType } from "@/shared/types";

export interface EmployeeSummary {
  id: string;
  name: string;
  jobTitle: string;
  countryCode: string;
  countryName: string;
  monitored: boolean;
  entityId: string | null;
  entityName: string;
  employmentType: EmploymentType;
  status: string;
  startDate: string | null;
  contractId: string | null;
  contractType: string | null;
  complianceStatus: ComplianceStatus;
  openIssues: number;
}

interface EmployeeRow {
  id: string;
  organization_id: string;
  name: string;
  job_title: string;
  country_code: string;
  entity_id: string | null;
  entity_name: string | null;
  employment_type: string;
  status: string;
  start_date: string | null;
  contract_id: string | null;
  contract_type: string | null;
  contract_status: string | null;
  actionable_issues: number;
  in_flight_issues: number;
}

const EMPLOYEE_SELECT = `
  SELECT e.id, e.organization_id, e.name, e.job_title, e.country_code, e.entity_id, e.employment_type,
         e.status, e.start_date,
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
    monitored: isMonitored(row.country_code),
    entityId: row.entity_id,
    entityName: row.entity_name ?? "—",
    employmentType: row.employment_type as EmploymentType,
    status: row.status,
    startDate: row.start_date,
    contractId: row.contract_id,
    contractType: row.contract_type,
    complianceStatus: row.contract_id
      ? deriveComplianceStatus({
          status: row.contract_status ?? "active",
          actionable_issues: row.actionable_issues,
          in_flight_issues: row.in_flight_issues,
        })
      : "draft",
    openIssues: row.actionable_issues + row.in_flight_issues,
  };
}

export function listEmployees(
  organizationId: string,
  filters: { search?: string | undefined; countryCode?: string | undefined } = {},
): EmployeeSummary[] {
  const where: string[] = ["e.organization_id = ?"];
  const params: string[] = [organizationId];

  if (filters.countryCode) {
    where.push("e.country_code = ?");
    params.push(filters.countryCode);
  }
  if (filters.search) {
    where.push("(LOWER(e.name) LIKE ? OR LOWER(e.job_title) LIKE ? OR LOWER(ent.name) LIKE ?)");
    const like = `%${filters.search.toLowerCase()}%`;
    params.push(like, like, like);
  }

  return getDb()
    .all<EmployeeRow>(`${EMPLOYEE_SELECT} WHERE ${where.join(" AND ")} ORDER BY e.name`, params)
    .map(toSummary);
}

export function getEmployee(organizationId: string, employeeId: string): EmployeeSummary {
  const row = getDb().get<EmployeeRow>(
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
  entityId: string | null;
  employmentType: EmploymentType;
  startDate: string | null;
}

export function createEmployee(input: CreateEmployeeInput): string {
  const db = getDb();

  const country = db.get<{ code: string }>("SELECT code FROM countries WHERE code = ?", [
    input.countryCode,
  ]);
  if (!country) {
    throw new AppError("validation_failed", "That country is not in the supported list.", {
      fields: [{ path: "countryCode", message: "Unknown country" }],
    });
  }

  if (input.entityId) {
    const entity = db.get<{ id: string; country_code: string }>(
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
  db.run(
    `INSERT INTO employees
       (id, organization_id, entity_id, name, job_title, country_code, employment_type, status, start_date,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    [
      id,
      input.organizationId,
      input.entityId,
      input.name,
      input.jobTitle,
      input.countryCode,
      input.employmentType,
      input.startDate,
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

export function listEntities(organizationId: string): EntitySummary[] {
  return getDb()
    .all<{ id: string; name: string; country_code: string; employee_count: number }>(
      `SELECT ent.id, ent.name, ent.country_code,
              (SELECT COUNT(*) FROM employees e WHERE e.entity_id = ent.id AND e.status = 'active') AS employee_count
       FROM employment_entities ent
       WHERE ent.organization_id = ?
       ORDER BY ent.name`,
      [organizationId],
    )
    .map((row) => ({
      id: row.id,
      name: row.name,
      countryCode: row.country_code,
      countryName: countryName(row.country_code),
      employeeCount: row.employee_count,
    }));
}
