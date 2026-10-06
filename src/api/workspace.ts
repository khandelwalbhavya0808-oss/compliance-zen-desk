/**
 * Organisation, people and coverage endpoints.
 */
import { z } from "zod";

import { mutation, query } from "./rpc";
import { authorized, authorizedMutation } from "./guard";
import { getDashboard } from "@/server/domain/dashboard";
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
  getEmployee,
  listEmployees,
  listEntities,
} from "@/server/domain/employees";
import { listIssues } from "@/server/domain/issues";
import { listContracts } from "@/server/domain/contracts";
import { auditAs, listAudit } from "@/server/domain/audit";
import { COUNTRY_DIRECTORY, isMonitored } from "@/server/compliance/registry";
import { ROLES } from "@/shared/types";

export const getOverview = query.handler(async () =>
  authorized("dashboard.overview", "organization:read", (context) =>
    getDashboard(context.organizationId),
  ),
);

export const getCountryDirectory = query.handler(async () =>
  authorized("workspace.countries", "organization:read", () =>
    COUNTRY_DIRECTORY.map((country) => ({ ...country, monitored: isMonitored(country.code) })),
  ),
);

export const getOrganizationFn = query.handler(async () =>
  authorized("organization.get", "organization:read", (context) => ({
    organization: getOrganization(context.organizationId),
    entities: listEntities(context.organizationId),
    coverage: listCoverage(context.organizationId),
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
    authorizedMutation("organization.update", "organization:update", (context) => {
      updateOrganization(context.organizationId, data);
      auditAs(context, {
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
    authorizedMutation("organization.invite", "users:invite", (context) => {
      const userId = inviteUser({ organizationId: context.organizationId, ...data });
      auditAs(context, {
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
    authorizedMutation("organization.update_role", "users:update_role", (context) => {
      updateUserRole(context.organizationId, data.userId, data.role);
      auditAs(context, {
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
    authorized("employees.get", "employees:read", (context) => ({
      employee: getEmployee(context.organizationId, data.employeeId),
      contracts: listContracts(context.organizationId, { employeeId: data.employeeId }).contracts,
      issues: listIssues(context.organizationId, { employeeId: data.employeeId }),
      history: listAudit(context.organizationId, { entityId: data.employeeId, limit: 20 }).entries,
    })),
  );

export const createEmployeeFn = mutation
  .validator(
    z.object({
      name: z.string().trim().min(2, "Enter the employee's name").max(120),
      jobTitle: z.string().trim().min(2, "Enter a job title").max(120),
      countryCode: z.string().length(2, "Select a country"),
      entityId: z.string().min(3).max(60).nullable(),
      employmentType: z.enum(["permanent", "fixed_term", "part_time", "contractor"]),
      startDate: z.string().trim().max(40).nullable(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("employees.create", "employees:write", (context) => {
      const employeeId = createEmployee({ organizationId: context.organizationId, ...data });
      auditAs(context, {
        action: "Added employee",
        entityType: "employee",
        entityId: employeeId,
        summary: `${data.name} — ${data.countryCode}`,
        metadata: { country: data.countryCode, employmentType: data.employmentType },
      });
      return { employeeId, monitored: isMonitored(data.countryCode) };
    }),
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
