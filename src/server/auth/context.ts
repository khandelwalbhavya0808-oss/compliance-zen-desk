/**
 * Request context and server-side authorisation.
 *
 * Every server function starts here. `requireAuth` resolves the session, checks
 * the permission the operation needs, and returns a context whose
 * `organizationId` is the only tenant key the domain layer will accept —
 * organisation ids are never read from client input.
 */
import { forbidden, notFound } from "../core/errors";
import { can, type Permission } from "@/shared/permissions";
import type { Role } from "@/shared/types";
import { requireSession, type SessionUser } from "./session";

export interface RequestContext {
  user: SessionUser;
  organizationId: string;
  sessionId: string;
  role: Role;
  can(permission: Permission): boolean;
  require(permission: Permission): void;
  /** Guards a row fetched by id against cross-tenant access. */
  assertOwned<T extends { organization_id: string }>(row: T | undefined, what: string): T;
}

export async function requireAuth(permission?: Permission): Promise<RequestContext> {
  const session = await requireSession();
  const role = session.user.role;

  const context: RequestContext = {
    user: session.user,
    organizationId: session.organizationId,
    sessionId: session.sessionId,
    role,
    can: (p) => can(role, p),
    require: (p) => {
      if (!can(role, p)) {
        throw forbidden(`Your role (${role}) cannot perform this action.`);
      }
    },
    assertOwned: (row, what) => {
      // A row belonging to another organisation is reported as missing, not as
      // forbidden — otherwise the error itself confirms the id exists.
      if (!row || row.organization_id !== session.organizationId) throw notFound(what);
      return row;
    },
  };

  if (permission) context.require(permission);
  return context;
}

/** Actor used when the monitoring pipeline writes on nobody's behalf. */
export const SYSTEM_ACTOR = { label: "Compliance engine", role: "System" } as const;
