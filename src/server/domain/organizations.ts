/**
 * Organisation, its people and its coverage.
 *
 * Multi-tenancy is enforced by the organisation id on the request context, not
 * by anything the caller sends, so every query here takes it as its first
 * argument and no function accepts an organisation id from user input.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { AppError, notFound } from "../core/errors";
import { countryName, isMonitored } from "../compliance/registry";
import { defaultPreferences } from "../notifications/dispatcher";
import { ROLES, type Role } from "@/shared/types";

export interface OrganizationProfile {
  id: string;
  name: string;
  slug: string;
  headquarters: string | null;
  plan: string;
  isDemo: boolean;
  createdAt: string;
  employeeCount: number;
  contractCount: number;
  entityCount: number;
  countryCount: number;
  monitoredCountryCount: number;
}

export function getOrganization(organizationId: string): OrganizationProfile {
  const row = getDb().get<{
    id: string;
    name: string;
    slug: string;
    headquarters: string | null;
    plan: string;
    is_demo: number;
    created_at: string;
  }>(
    "SELECT id, name, slug, headquarters, plan, is_demo, created_at FROM organizations WHERE id = ?",
    [organizationId],
  );
  if (!row) throw notFound("Organisation");

  const counts = getDb().get<{
    employees: number;
    contracts: number;
    entities: number;
    countries: number;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM employees WHERE organization_id = ? AND status = 'active') AS employees,
       (SELECT COUNT(*) FROM contracts WHERE organization_id = ? AND status != 'archived') AS contracts,
       (SELECT COUNT(*) FROM employment_entities WHERE organization_id = ?) AS entities,
       (SELECT COUNT(DISTINCT country_code) FROM employees WHERE organization_id = ?) AS countries`,
    [organizationId, organizationId, organizationId, organizationId],
  );

  const monitored = getDb()
    .all<{ country_code: string }>(
      "SELECT DISTINCT country_code FROM employees WHERE organization_id = ?",
      [organizationId],
    )
    .filter((row) => isMonitored(row.country_code)).length;

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    headquarters: row.headquarters,
    plan: row.plan,
    isDemo: row.is_demo === 1,
    createdAt: row.created_at,
    employeeCount: counts?.employees ?? 0,
    contractCount: counts?.contracts ?? 0,
    entityCount: counts?.entities ?? 0,
    countryCount: counts?.countries ?? 0,
    monitoredCountryCount: monitored,
  };
}

export function updateOrganization(
  organizationId: string,
  patch: { name?: string | undefined; headquarters?: string | undefined },
): void {
  const fields: string[] = [];
  const params: string[] = [];
  if (patch.name !== undefined) {
    fields.push("name = ?");
    params.push(patch.name);
  }
  if (patch.headquarters !== undefined) {
    fields.push("headquarters = ?");
    params.push(patch.headquarters);
  }
  if (fields.length === 0) return;

  fields.push("updated_at = ?");
  params.push(new Date().toISOString(), organizationId);
  getDb().run(`UPDATE organizations SET ${fields.join(", ")} WHERE id = ?`, params);
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: string;
  lastActiveAt: string | null;
  createdAt: string;
  hasPassword: boolean;
}

export function listTeam(organizationId: string): TeamMember[] {
  return getDb()
    .all<{
      id: string;
      name: string;
      email: string;
      role: string;
      status: string;
      last_active_at: string | null;
      created_at: string;
      password_hash: string | null;
    }>(
      `SELECT id, name, email, role, status, last_active_at, created_at, password_hash
       FROM users WHERE organization_id = ? ORDER BY name`,
      [organizationId],
    )
    .map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role as Role,
      status: row.status,
      lastActiveAt: row.last_active_at,
      createdAt: row.created_at,
      hasPassword: row.password_hash !== null,
    }));
}

export function inviteUser(input: {
  organizationId: string;
  name: string;
  email: string;
  role: Role;
}): string {
  const email = input.email.trim().toLowerCase();
  const existing = getDb().get<{ id: string }>("SELECT id FROM users WHERE email = ?", [email]);
  if (existing) {
    throw new AppError("conflict", "Somebody with that email address already has an account.", {
      fields: [{ path: "email", message: "Already in use" }],
    });
  }

  const id = newId("usr");
  const now = new Date().toISOString();
  getDb().run(
    `INSERT INTO users (id, organization_id, name, email, role, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'invited', ?, ?)`,
    [id, input.organizationId, input.name, email, input.role, now, now],
  );
  defaultPreferences(input.organizationId, id);
  return id;
}

export function updateUserRole(organizationId: string, userId: string, role: Role): void {
  if (!ROLES.includes(role)) {
    throw new AppError("validation_failed", "Unknown role.", {
      fields: [{ path: "role", message: "Unknown role" }],
    });
  }
  const user = getDb().get<{ id: string; role: string }>(
    "SELECT id, role FROM users WHERE id = ? AND organization_id = ?",
    [userId, organizationId],
  );
  if (!user) throw notFound("User");

  if (user.role === "owner") {
    const owners = getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM users WHERE organization_id = ? AND role = 'owner' AND status = 'active'",
      [organizationId],
    );
    if ((owners?.count ?? 0) <= 1 && role !== "owner") {
      throw new AppError("conflict", "An organisation must keep at least one owner.");
    }
  }

  getDb().run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [
    role,
    new Date().toISOString(),
    userId,
  ]);
}

export interface CountryCoverage {
  code: string;
  name: string;
  monitored: boolean;
  employees: number;
  contracts: number;
  openIssues: number;
  changes: number;
}

export function listCoverage(organizationId: string): CountryCoverage[] {
  return getDb()
    .all<{
      code: string;
      employees: number;
      contracts: number;
      open_issues: number;
      changes: number;
    }>(
      `SELECT e.country_code AS code,
              COUNT(DISTINCT e.id) AS employees,
              COUNT(DISTINCT c.id) AS contracts,
              (SELECT COUNT(*) FROM compliance_issues i
                 JOIN contracts ic ON ic.id = i.contract_id
                 WHERE i.organization_id = ? AND ic.country_code = e.country_code
                   AND i.status NOT IN ('approved', 'rejected', 'dismissed')) AS open_issues,
              (SELECT COUNT(*) FROM regulatory_changes rc WHERE rc.country_code = e.country_code) AS changes
       FROM employees e
       LEFT JOIN contracts c ON c.employee_id = e.id AND c.status != 'archived'
       WHERE e.organization_id = ? AND e.status = 'active'
       GROUP BY e.country_code
       ORDER BY employees DESC`,
      [organizationId, organizationId],
    )
    .map((row) => ({
      code: row.code,
      name: countryName(row.code),
      monitored: isMonitored(row.code),
      employees: row.employees,
      contracts: row.contracts,
      openIssues: row.open_issues,
      changes: row.changes,
    }));
}
