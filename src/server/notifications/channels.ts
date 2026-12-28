/**
 * Notification channels.
 *
 * A channel takes an already-resolved message and delivers it. Adding Slack or
 * a webhook later means implementing this interface and registering it in the
 * dispatcher — no caller changes.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { env } from "../core/env";
import { logger } from "../core/logger";
import type { NotificationType } from "@/shared/types";

export interface ChannelMessage {
  organizationId: string;
  userId: string | null;
  toEmail: string | null;
  type: NotificationType;
  title: string;
  body: string;
  severity: "info" | "warning" | "critical";
  entityType: string | null;
  entityId: string | null;
  /** Deep link into the app, e.g. /app/issues/iss_123 */
  link: string | null;
}

export interface NotificationChannel {
  readonly name: "in_app" | "email";
  deliver(message: ChannelMessage): Promise<void> | void;
}

export const inAppChannel: NotificationChannel = {
  name: "in_app",
  async deliver(message) {
    await getDb().run(
      `INSERT INTO notifications
         (id, organization_id, user_id, type, title, body, entity_type, entity_id, severity, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId("not"),
        message.organizationId,
        message.userId,
        message.type,
        message.title,
        message.body,
        message.entityType,
        message.entityId,
        message.severity,
        new Date().toISOString(),
      ],
    );
  },
};

/**
 * Email transport.
 *
 * Mail is always persisted to `email_outbox` first, so a delivery failure is
 * visible and replayable rather than lost. Without a configured provider the
 * outbox itself is the delivery target, which is what the demo runs on.
 */
export interface EmailTransport {
  readonly name: string;
  send(email: { to: string; subject: string; text: string }): Promise<void>;
}

const outboxOnlyTransport: EmailTransport = {
  name: "outbox",
  async send() {
    /* The outbox row is the delivery. Nothing further to do. */
  },
};

const webhookTransport = (url: string): EmailTransport => ({
  name: "webhook",
  async send(email) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: env.emailFrom, ...email }),
    });
    if (!response.ok) throw new Error(`Email webhook responded ${response.status}`);
  },
});

export function getEmailTransport(): EmailTransport {
  return env.emailWebhookUrl ? webhookTransport(env.emailWebhookUrl) : outboxOnlyTransport;
}

export const emailChannel: NotificationChannel = {
  name: "email",
  async deliver(message) {
    if (!message.toEmail) return;

    const transport = getEmailTransport();
    const id = newId("eml");
    const subject = message.title;
    const text = [
      message.body,
      "",
      message.link ? `Open in Kindred: ${message.link}` : "",
      "",
      "You are receiving this because you are responsible for employment compliance in this organisation.",
    ]
      .filter(Boolean)
      .join("\n");

    await getDb().run(
      `INSERT INTO email_outbox (id, organization_id, to_email, subject, body_text, status, provider, created_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
      [
        id,
        message.organizationId,
        message.toEmail,
        subject,
        text,
        transport.name,
        new Date().toISOString(),
      ],
    );

    try {
      await transport.send({ to: message.toEmail, subject, text });
      await getDb().run("UPDATE email_outbox SET status = 'sent', sent_at = ? WHERE id = ?", [
        new Date().toISOString(),
        id,
      ]);
    } catch (error) {
      await getDb().run("UPDATE email_outbox SET status = 'failed', error = ? WHERE id = ?", [
        error instanceof Error ? error.message.slice(0, 200) : "unknown transport error",
        id,
      ]);
      logger.warn("notifications.email_failed", { transport: transport.name });
    }
  },
};
