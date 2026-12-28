/**
 * Organisation, people and coverage endpoints.
 */
import { z } from "zod";

import { mutation, query } from "./rpc";
import { authorized, authorizedMutation } from "./guard";
import { getDashboard } from "@/server/domain/dashboard";
import { getSampleRecords } from "@/server/domain/sample";
import {
  getOrganization,
  inviteUser,
  listCoverage,
  listTeam,
  updateOrganization,
  updateUserRole,
} from "@/server/domain/organizations";
import {
  createEmployee,
  deleteEmployeePermanently,
  getEmployee,
  listEmployees,
  listEntities,
  markEmployeeLeft,
  reinstateEmployee,
} from "@/server/domain/employees";
import { listIssues } from "@/server/domain/issues";
import { listContracts } from "@/server/domain/contracts";
import { auditAs, listAudit } from "@/server/domain/audit";
import { isMonitored } from "@/server/compliance/registry";
import { getDb } from "@/server/db/driver";
import { SUBDIVISION_LABELS, subdivisionsFor } from "@/shared/jurisdictions";
import { ROLES } from "@/shared/types";

export const getOverview = query.handler(async () =>
  authorized("dashboard.overview", "organization:read", async (context) => ({
    ...(await getDashboard(context.organizationId)),
    // The guided first run's sample, so the dashboard can label and remove it.
    sample: await getSampleRecords(context.organizationId),
  })),
);

/**
 * Countries come from the `countries` table the registry bootstraps, so filters
 * and forms offer exactly what the database can store and report on.
 */
export const getCountryDirectory = query.handler(async () =>
  authorized("workspace.countries", "organization:read", async () =>
    (
      await getDb().all<{ code: string; name: string; monitoring_enabled: number }>(
        // The EU publishes law but is not a country of employment.
        "SELECT code, name, monitoring_enabled FROM countries WHERE is_supranational = 0 ORDER BY name",
      )
    ).map((country) => ({
      code: country.code,
      name: country.name,
      monitored: country.monitoring_enabled === 1 && isMonitored(country.code),
      subdivisionLabel: SUBDIVISION_LABELS[country.code] ?? null,
      subdivisions: subdivisionsFor(country.code).map(({ code, name }) => ({ code, name })),
    })),
  ),
);

export const getOrganizationFn = query.handler(async () =>
  authorized("organization.get", "organization:read", async (context) => ({
    organization: await getOrganization(context.organizationId),
    entities: await listEntities(context.organizationId),
    coverage: await listCoverage(context.organizationId),
  })),
);

export const updateOrganizationFn = mutation
  .validator(
    z.object({
      name: z.string().trim().min(2, "Enter a name").max(120).optional(),
      headquarters: z.string().trim().max(120).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("organization.update", "organization:update", async (context) => {
      await updateOrganization(context.organizationId, data);
      await auditAs(context, {
        action: "Updated organisation settings",
        entityType: "organization",
        entityId: context.organizationId,
        summary: "Company information changed",
        metadata: { fields: Object.keys(data).join(", ") },
      });
      return getOrganization(context.organizationId);
    }),
  );

export const getTeam = query.handler(async () =>
  authorized("organization.team", "users:read", (context) => listTeam(context.organizationId)),
);

export const inviteUserFn = mutation
  .validator(
    z.object({
      name: z.string().trim().min(2, "Enter a name").max(120),
      email: z.string().trim().email("Enter a valid email address").max(200),
      role: z.enum(ROLES),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("organization.invite", "users:invite", async (context) => {
      const userId = await inviteUser({ organizationId: context.organizationId, ...data });
      await auditAs(context, {
        action: "Invited user",
        entityType: "user",
        entityId: userId,
        summary: `${data.name} invited as ${data.role}`,
        metadata: { role: data.role },
      });
      return { userId };
    }),
  );

export const updateUserRoleFn = mutation
  .validator(z.object({ userId: z.string().min(3).max(60), role: z.enum(ROLES) }))
  .handler(async ({ data }) =>
    authorizedMutation("organization.update_role", "users:update_role", async (context) => {
      await updateUserRole(context.organizationId, data.userId, data.role);
      await auditAs(context, {
        action: "Changed user role",
        entityType: "user",
        entityId: data.userId,
        summary: `Role set to ${data.role}`,
        metadata: { role: data.role },
      });
      return { userId: data.userId, role: data.role };
    }),
  );

export const listEmployeesFn = query
  .validator(
    z.object({
      search: z.string().trim().max(120).optional(),
      countryCode: z.string().length(2).optional(),
      subdivisionCode: z.string().min(4).max(6).optional(),
      includeLeft: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("employees.list", "employees:read", (context) =>
      listEmployees(context.organizationId, data),
    ),
  );

export const getEmployeeFn = query
  .validator(z.object({ employeeId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorized("employees.get", "employees:read", async (context) => ({
      employee: await getEmployee(context.organizationId, data.employeeId),
      contracts: (await listContracts(context.organizationId, { employeeId: data.employeeId }))
        .contracts,
      issues: await listIssues(context.organizationId, { employeeId: data.employeeId }),
      history: (await listAudit(context.organizationId, { entityId: data.employeeId, limit: 20 }))
        .entries,
    })),
  );

export const createEmployeeFn = mutation
  .validator(
    z.object({
      name: z.string().trim().min(2, "Enter the employee's name").max(120),
      jobTitle: z.string().trim().min(2, "Enter a job title").max(120),
      countryCode: z.string().length(2, "Select a country"),
      subdivisionCode: z.string().min(4).max(6).nullable().optional(),
      entityId: z.string().min(3).max(60).nullable(),
      employmentType: z.enum(["permanent", "fixed_term", "part_time", "contractor"]),
      startDate: z.string().trim().max(40).nullable(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("employees.create", "employees:write", async (context) => {
      const employeeId = await createEmployee({ organizationId: context.organizationId, ...data });
      await auditAs(context, {
        action: "Added employee",
        entityType: "employee",
        entityId: employeeId,
        summary: `${data.name} — ${data.subdivisionCode ?? data.countryCode}`,
        metadata: {
          country: data.countryCode,
          subdivision: data.subdivisionCode ?? "",
          employmentType: data.employmentType,
        },
      });
      return { employeeId, monitored: isMonitored(data.countryCode) };
    }),
  );

/** Records that someone has left. Keeps their history; nothing is deleted. */
export const markEmployeeLeftFn = mutation
  .validator(
    z.object({
      employeeId: z.string().min(3).max(60),
      leftOn: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date employment ended"),
      reason: z.string().trim().max(500).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("employees.mark_left", "employees:write", (context) =>
      markEmployeeLeft(context, data.employeeId, { leftOn: data.leftOn, reason: data.reason }),
    ),
  );

/** Undoes a leave recorded by mistake. */
export const reinstateEmployeeFn = mutation
  .validator(z.object({ employeeId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorizedMutation("employees.reinstate", "employees:write", (context) =>
      reinstateEmployee(context, data.employeeId),
    ),
  );

/** Permanently removes an employee added by mistake. Owners and admins only. */
export const deleteEmployeeFn = mutation
  .validator(
    z.object({
      employeeId: z.string().min(3).max(60),
      confirmName: z.string().trim().min(1, "Type the employee's name to confirm").max(120),
      reason: z.string().trim().max(500).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("employees.delete", "employees:delete", (context) =>
      deleteEmployeePermanently(context, data.employeeId, data.confirmName, data.reason),
    ),
  );

export const listEntitiesFn = query.handler(async () =>
  authorized("entities.list", "employees:read", (context) => listEntities(context.organizationId)),
);

export const listAuditFn = query
  .validator(
    z.object({
      entityType: z.string().max(40).optional(),
      entityId: z.string().max(60).optional(),
      action: z.string().max(80).optional(),
      limit: z.number().int().min(1).max(500).optional(),
      offset: z.number().int().min(0).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("audit.list", "audit:read", (context) => listAudit(context.organizationId, data)),
  );
