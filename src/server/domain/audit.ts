/**
 * Audit log.
 *
 * Append-only by contract: there is no update or delete path in this module.
 * Entries carry the actor, the entity, the version transition and the reason —
 * the four things a labour inspector or an internal auditor asks for.
 * Metadata is a small JSON object; contract wording never goes in it.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { currentIpHash } from "../auth/session";
import type { RequestContext } from "../auth/context";
import { ROLE_LABELS } from "@/shared/types";

export type AuditEntityType =
  | "organization"
  | "user"
  | "employee"
  | "contract"
  | "contract_version"
  | "document"
  | "regulatory_change"
  | "regulatory_source"
  | "compliance_issue"
  | "ai_draft"
  | "review"
  | "notification"
  | "session";

export interface AuditInput {
  organizationId: string;
  userId?: string | null;
  actorLabel: string;
  actorRole: string;
  action: string;
  entityType: AuditEntityType;
  entityId: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
  fromVersion?: string | null;
  toVersion?: string | null;
  reason?: string | null;
  ipHash?: string | null;
}

export async function recordAudit(input: AuditInput): Promise<string> {
  const id = newId("aud");
  await getDb().run(
    `INSERT INTO audit_logs
       (id, organization_id, user_id, actor_label, actor_role, action, entity_type, entity_id,
        summary, metadata, from_version, to_version, reason, ip_hash, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.organizationId,
      input.userId ?? null,
      input.actorLabel,
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      input.summary,
      JSON.stringify(input.metadata ?? {}),
      input.fromVersion ?? null,
      input.toVersion ?? null,
      input.reason ?? null,
      input.ipHash ?? null,
      new Date().toISOString(),
    ],
  );
  return id;
}

/** Convenience wrapper that fills the actor fields from the request context. */
export async function auditAs(
  context: RequestContext,
  input: Omit<AuditInput, "organizationId" | "userId" | "actorLabel" | "actorRole" | "ipHash">,
): Promise<string> {
  return recordAudit({
    ...input,
    organizationId: context.organizationId,
    userId: context.user.id,
    actorLabel: context.user.name,
    actorRole: ROLE_LABELS[context.role],
    ipHash: currentIpHash(),
  });
}

export interface AuditRow {
  id: string;
  actor_label: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  metadata: string;
  from_version: string | null;
  to_version: string | null;
  reason: string | null;
  timestamp: string;
}

export interface AuditEntry {
  id: string;
  actorLabel: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  metadata: Record<string, string | number | boolean>;
  fromVersion: string | null;
  toVersion: string | null;
  reason: string | null;
  timestamp: string;
}

function toEntry(row: AuditRow): AuditEntry {
  let metadata: Record<string, string | number | boolean> = {};
  try {
    metadata = JSON.parse(row.metadata) as Record<string, string | number | boolean>;
  } catch {
    metadata = {};
  }
  return {
    id: row.id,
    actorLabel: row.actor_label,
    actorRole: row.actor_role,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    summary: row.summary,
    metadata,
    fromVersion: row.from_version,
    toVersion: row.to_version,
    reason: row.reason,
    timestamp: row.timestamp,
  };
}

export interface AuditQuery {
  entityType?: string | undefined;
  entityId?: string | undefined;
  action?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export async function listAudit(organizationId: string, query: AuditQuery = {}) {
  const where: string[] = ["organization_id = ?"];
  const params: (string | number)[] = [organizationId];

  if (query.entityType) {
    where.push("entity_type = ?");
    params.push(query.entityType);
  }
  if (query.entityId) {
    where.push("entity_id = ?");
    params.push(query.entityId);
  }
  if (query.action) {
    where.push("action = ?");
    params.push(query.action);
  }

  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const offset = Math.max(query.offset ?? 0, 0);

  const total = await getDb().get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM audit_logs WHERE ${where.join(" AND ")}`,
    params,
  );

  const rows = await getDb().all<AuditRow>(
    `SELECT id, actor_label, actor_role, action, entity_type, entity_id, summary, metadata,
            from_version, to_version, reason, timestamp
     FROM audit_logs
     WHERE ${where.join(" AND ")}
     ORDER BY timestamp DESC, id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return { entries: rows.map(toEntry), total: total?.count ?? 0, limit, offset };
}
