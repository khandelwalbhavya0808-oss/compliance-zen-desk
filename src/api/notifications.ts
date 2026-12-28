/**
 * Notification endpoints.
 */
import { z } from "zod";

import { mutation, query } from "./rpc";
import { authorized, authorizedMutation } from "./guard";
import {
  countUnread,
  listNotifications,
  listOutbox,
  listPreferences,
  markRead,
  setPreference,
} from "@/server/domain/notifications";
import { auditAs } from "@/server/domain/audit";
import { NOTIFICATION_TYPES } from "@/shared/types";

export const listNotificationsFn = query
  .validator(
    z.object({
      unreadOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("notifications.list", "notifications:read", async (context) => ({
      notifications: await listNotifications(context.organizationId, context.user.id, data),
      unread: await countUnread(context.organizationId, context.user.id),
    })),
  );

export const markNotificationReadFn = mutation
  .validator(z.object({ notificationId: z.string().max(60).optional() }))
  .handler(async ({ data }) =>
    authorizedMutation("notifications.mark_read", "notifications:read", async (context) => ({
      updated: await markRead(context.organizationId, context.user.id, data.notificationId),
      unread: await countUnread(context.organizationId, context.user.id),
    })),
  );

export const getNotificationSettingsFn = query.handler(async () =>
  authorized("notifications.settings", "notifications:read", async (context) => ({
    preferences: await listPreferences(context.organizationId, context.user.id),
    outbox: context.can("audit:read") ? await listOutbox(context.organizationId, 20) : [],
  })),
);

export const setNotificationPreferenceFn = mutation
  .validator(
    z.object({
      type: z.enum(NOTIFICATION_TYPES),
      emailEnabled: z.boolean().optional(),
      inAppEnabled: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation(
      "notifications.set_preference",
      "notifications:configure",
      async (context) => {
        await setPreference(context.organizationId, context.user.id, data.type, {
          ...(data.emailEnabled !== undefined ? { emailEnabled: data.emailEnabled } : {}),
          ...(data.inAppEnabled !== undefined ? { inAppEnabled: data.inAppEnabled } : {}),
        });
        await auditAs(context, {
          action: "Changed notification preference",
          entityType: "notification",
          entityId: data.type,
          summary: `${data.type} updated`,
          metadata: {
            email: data.emailEnabled ?? "unchanged",
            inApp: data.inAppEnabled ?? "unchanged",
          },
        });
        return listPreferences(context.organizationId, context.user.id);
      },
    ),
  );
