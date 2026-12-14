/**
 * Notification dispatcher.
 *
 * Decides *who* should hear about an event, checks each recipient's
 * preferences, then fans the message out across the registered channels. The
 * routing table is role-based: a legal reviewer hears about approvals due, HR
 * hears about their contracts, everybody optional beyond that.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { NOTIFICATION_TYPES, type NotificationType, type Role } from "@/shared/types";
import {
  emailChannel,
  inAppChannel,
  type ChannelMessage,
  type NotificationChannel,
} from "./channels";

const CHANNELS: NotificationChannel[] = [inAppChannel, emailChannel];

/** Roles that receive each notification type by default. */
const ROUTING: Record<NotificationType, Role[]> = {
  regulatory_change_detected: ["owner", "admin", "legal", "hr"],
  contract_affected: ["owner", "admin", "legal", "hr"],
  ai_draft_ready: ["owner", "admin", "legal", "reviewer"],
  review_required: ["owner", "admin", "legal"],
  contract_approved: ["owner", "admin", "legal", "hr"],
  effective_date_upcoming: ["owner", "admin", "legal", "hr"],
};

const SEVERITY: Record<NotificationType, ChannelMessage["severity"]> = {
  regulatory_change_detected: "info",
  contract_affected: "warning",
  ai_draft_ready: "info",
  review_required: "warning",
  contract_approved: "info",
  effective_date_upcoming: "critical",
};

interface RecipientRow {
  id: string;
  email: string;
  role: string;
  email_enabled: number | null;
  in_app_enabled: number | null;
}

export interface NotifyInput {
  organizationId: string;
  type: NotificationType;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
  link?: string;
  /** Restrict delivery to specific users instead of the role routing table. */
  userIds?: string[];
}

export async function notify(input: NotifyInput): Promise<number> {
  const targeted = input.userIds && input.userIds.length > 0 ? input.userIds : undefined;
  const audience = targeted ?? ROUTING[input.type];
  const filter = targeted
    ? `u.id IN (${targeted.map(() => "?").join(", ")})`
    : `u.role IN (${audience.map(() => "?").join(", ")})`;

  // Parameter order follows the statement: preference type, organisation, audience.
  const recipients = await getDb().all<RecipientRow>(
    `SELECT u.id, u.email, u.role, p.email_enabled, p.in_app_enabled
     FROM users u
     LEFT JOIN notification_preferences p ON p.user_id = u.id AND p.type = ?
     WHERE u.organization_id = ? AND u.status = 'active' AND ${filter}`,
    [input.type, input.organizationId, ...audience],
  );

  let delivered = 0;
  for (const recipient of recipients) {
    const wantsInApp = recipient.in_app_enabled === null ? true : recipient.in_app_enabled === 1;
    const wantsEmail = recipient.email_enabled === null ? true : recipient.email_enabled === 1;

    const message: ChannelMessage = {
      organizationId: input.organizationId,
      userId: recipient.id,
      toEmail: wantsEmail ? recipient.email : null,
      type: input.type,
      title: input.title,
      body: input.body,
      severity: SEVERITY[input.type],
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      link: input.link ?? null,
    };

    for (const channel of CHANNELS) {
      if (channel.name === "in_app" && !wantsInApp) continue;
      if (channel.name === "email" && !wantsEmail) continue;
      try {
        await channel.deliver(message);
        delivered += 1;
      } catch (error) {
        logger.warn("notifications.channel_failed", { channel: channel.name, type: input.type });
        void error;
      }
    }
  }

  return delivered;
}

export async function defaultPreferences(organizationId: string, userId: string): Promise<void> {
  const db = getDb();
  for (const type of NOTIFICATION_TYPES) {
    await db.run(
      `INSERT INTO notification_preferences
         (id, organization_id, user_id, type, email_enabled, in_app_enabled)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT DO NOTHING`,
      [newId("not"), organizationId, userId, type, type === "regulatory_change_detected" ? 0 : 1],
    );
  }
}
