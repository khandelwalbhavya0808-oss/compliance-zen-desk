/**
 * Notification reads and preferences.
 *
 * Delivery lives in `server/notifications`; this module is the organisation's
 * view of what was sent, what is unread, and which channels each person wants.
 * The email outbox is exposed too — a compliance team needs to be able to prove
 * a notice went out, not just trust that it did.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { NOTIFICATION_TYPES, type NotificationType } from "@/shared/types";

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  severity: string;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export async function listNotifications(
  organizationId: string,
  userId: string,
  options: { unreadOnly?: boolean | undefined; limit?: number | undefined } = {},
): Promise<NotificationView[]> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const unread = options.unreadOnly ? "AND read_at IS NULL" : "";

  return (
    await getDb().all<{
      id: string;
      type: string;
      title: string;
      body: string;
      severity: string;
      entity_type: string | null;
      entity_id: string | null;
      read_at: string | null;
      created_at: string;
    }>(
      `SELECT id, type, title, body, severity, entity_type, entity_id, read_at, created_at
       FROM notifications
       WHERE organization_id = ? AND user_id = ? ${unread}
       ORDER BY created_at DESC
       LIMIT ?`,
      [organizationId, userId, limit],
    )
  ).map((row) => ({
    id: row.id,
    type: row.type as NotificationType,
    title: row.title,
    body: row.body,
    severity: row.severity,
    entityType: row.entity_type,
    entityId: row.entity_id,
    readAt: row.read_at,
    createdAt: row.created_at,
  }));
}

export async function countUnread(organizationId: string, userId: string): Promise<number> {
  const row = await getDb().get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM notifications WHERE organization_id = ? AND user_id = ? AND read_at IS NULL",
    [organizationId, userId],
  );
  return row?.count ?? 0;
}

export async function markRead(
  organizationId: string,
  userId: string,
  notificationId?: string,
): Promise<number> {
  const now = new Date().toISOString();
  if (notificationId) {
    return (
      await getDb().run(
        "UPDATE notifications SET read_at = ? WHERE id = ? AND organization_id = ? AND user_id = ? AND read_at IS NULL",
        [now, notificationId, organizationId, userId],
      )
    ).changes;
  }
  return (
    await getDb().run(
      "UPDATE notifications SET read_at = ? WHERE organization_id = ? AND user_id = ? AND read_at IS NULL",
      [now, organizationId, userId],
    )
  ).changes;
}

export interface PreferenceView {
  type: NotificationType;
  emailEnabled: boolean;
  inAppEnabled: boolean;
}

export async function listPreferences(
  organizationId: string,
  userId: string,
): Promise<PreferenceView[]> {
  const rows = await getDb().all<{ type: string; email_enabled: number; in_app_enabled: number }>(
    "SELECT type, email_enabled, in_app_enabled FROM notification_preferences WHERE organization_id = ? AND user_id = ?",
    [organizationId, userId],
  );
  const byType = new Map(rows.map((row) => [row.type, row]));

  return NOTIFICATION_TYPES.map((type) => {
    const row = byType.get(type);
    return {
      type,
      emailEnabled: row ? row.email_enabled === 1 : true,
      inAppEnabled: row ? row.in_app_enabled === 1 : true,
    };
  });
}

export async function setPreference(
  organizationId: string,
  userId: string,
  type: NotificationType,
  patch: { emailEnabled?: boolean | undefined; inAppEnabled?: boolean | undefined },
): Promise<void> {
  const db = getDb();
  const existing = await db.get<{ id: string; email_enabled: number; in_app_enabled: number }>(
    "SELECT id, email_enabled, in_app_enabled FROM notification_preferences WHERE user_id = ? AND type = ?",
    [userId, type],
  );

  const email = patch.emailEnabled ?? (existing ? existing.email_enabled === 1 : true);
  const inApp = patch.inAppEnabled ?? (existing ? existing.in_app_enabled === 1 : true);

  if (existing) {
    await db.run(
      "UPDATE notification_preferences SET email_enabled = ?, in_app_enabled = ? WHERE id = ?",
      [email ? 1 : 0, inApp ? 1 : 0, existing.id],
    );
    return;
  }

  await db.run(
    `INSERT INTO notification_preferences (id, organization_id, user_id, type, email_enabled, in_app_enabled)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [newId("not"), organizationId, userId, type, email ? 1 : 0, inApp ? 1 : 0],
  );
}

export interface OutboxEntry {
  id: string;
  toEmail: string;
  subject: string;
  status: string;
  provider: string;
  createdAt: string;
  sentAt: string | null;
  error: string | null;
}

export async function listOutbox(organizationId: string, limit = 25): Promise<OutboxEntry[]> {
  return (
    await getDb().all<{
      id: string;
      to_email: string;
      subject: string;
      status: string;
      provider: string;
      created_at: string;
      sent_at: string | null;
      error: string | null;
    }>(
      `SELECT id, to_email, subject, status, provider, created_at, sent_at, error
       FROM email_outbox WHERE organization_id = ? ORDER BY created_at DESC LIMIT ?`,
      [organizationId, Math.min(Math.max(limit, 1), 100)],
    )
  ).map((row) => ({
    id: row.id,
    toEmail: row.to_email,
    subject: row.subject,
    status: row.status,
    provider: row.provider,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    error: row.error,
  }));
}
