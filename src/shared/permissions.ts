/**
 * Role-based permissions.
 *
 * The matrix lives in shared code so the interface can hide actions a user
 * cannot take, but hiding is never the control: every server function calls
 * `requirePermission` before it touches data. The client copy is a convenience,
 * the server copy is the authority.
 */
import type { Role } from "./types";

export const PERMISSIONS = [
  "organization:read",
  "organization:update",
  "users:read",
  "users:invite",
  "users:update_role",
  "employees:read",
  "employees:write",
  "employees:delete",
  "contracts:read",
  "contracts:upload",
  "contracts:update",
  "documents:download",
  "regulatory:read",
  "regulatory:run_monitor",
  "issues:read",
  "issues:analyze",
  "issues:open_review",
  "issues:dismiss",
  "reviews:comment",
  "reviews:approve",
  "audit:read",
  "notifications:read",
  "notifications:configure",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: Permission[] = [
  "organization:read",
  "users:read",
  "employees:read",
  "contracts:read",
  "regulatory:read",
  "issues:read",
  "audit:read",
  "notifications:read",
];

const REVIEWER: Permission[] = [
  ...VIEWER,
  "reviews:comment",
  "documents:download",
  "notifications:configure",
];

const HR: Permission[] = [
  ...REVIEWER,
  "employees:write",
  "contracts:upload",
  "contracts:update",
  "issues:analyze",
  "issues:open_review",
  "regulatory:run_monitor",
];

const LEGAL: Permission[] = [...HR, "reviews:approve", "issues:dismiss"];

const ADMIN: Permission[] = [
  ...LEGAL,
  "organization:update",
  "users:invite",
  "users:update_role",
  // Permanent deletion erases contract history, so it sits above HR and Legal.
  "employees:delete",
];

const OWNER: Permission[] = [...ADMIN];

const MATRIX: Record<Role, ReadonlySet<Permission>> = {
  viewer: new Set(VIEWER),
  reviewer: new Set(REVIEWER),
  hr: new Set(HR),
  legal: new Set(LEGAL),
  admin: new Set(ADMIN),
  owner: new Set(OWNER),
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].has(permission);
}

export function permissionsFor(role: Role): Permission[] {
  return [...MATRIX[role]];
}
