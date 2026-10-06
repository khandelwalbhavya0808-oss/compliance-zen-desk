import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/app-shell";
import { ActionButton } from "@/components/actions";
import { AsyncSection, EmptyState, Panel } from "@/components/panels";
import { formatDateTime, relativeTime } from "@/lib/format";
import { useMarkNotificationRead, useNotifications, notificationsQueryOptions } from "@/lib/api";
import { NOTIFICATION_TYPE_LABELS, type NotificationType } from "@/shared/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/notifications")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(notificationsQueryOptions({ limit: 100 })),
  head: () => ({
    meta: [
      { title: "Notifications — Kindred" },
      { name: "description", content: "Compliance alerts sent to you." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Notifications,
});

const SEVERITY_STYLES: Record<string, string> = {
  critical: "border-l-terracotta",
  warning: "border-l-ochre",
  info: "border-l-border",
};

function linkFor(entityType: string | null, entityId: string | null) {
  if (!entityType || !entityId) return null;
  if (entityType === "regulatory_change")
    return { to: "/app/changes/$changeId", params: { changeId: entityId } };
  if (entityType === "compliance_issue")
    return { to: "/app/issues/$issueId", params: { issueId: entityId } };
  if (entityType === "contract")
    return { to: "/app/contracts/$contractId", params: { contractId: entityId } };
  return null;
}

function Notifications() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const notifications = useNotifications({
    ...(unreadOnly ? { unreadOnly: true } : {}),
    limit: 100,
  });
  const markRead = useMarkNotificationRead();

  return (
    <>
      <PageHeader
        eyebrow="Alerts"
        title="Notifications"
        description="What the monitoring pipeline and your colleagues have raised for you. Email delivery follows the same rules — configure both in Settings."
        actions={
          <ActionButton
            variant="secondary"
            loading={markRead.isPending && markRead.variables === undefined}
            onClick={() =>
              markRead.mutate(undefined, {
                onSuccess: (result) => toast.success(`${result.updated} marked as read`),
              })
            }
            icon={<CheckCheck className="h-4 w-4" />}
          >
            Mark all read
          </ActionButton>
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(event) => setUnreadOnly(event.target.checked)}
            className="h-4 w-4 rounded border-border accent-terracotta"
          />
          Unread only
        </label>

        <Panel className="mt-5">
          <AsyncSection
            query={notifications}
            isEmpty={(data) => data.notifications.length === 0}
            empty={
              <EmptyState
                title={unreadOnly ? "Nothing unread" : "No notifications yet"}
                description="You will hear when a monitored source publishes a change, a draft is ready, or a contract version is approved."
              />
            }
          >
            {(data) => (
              <ul className="divide-y divide-border">
                {data.notifications.map((notification) => {
                  const target = linkFor(notification.entityType, notification.entityId);
                  const body = (
                    <>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-espresso">
                          {NOTIFICATION_TYPE_LABELS[notification.type as NotificationType] ??
                            notification.type}
                        </span>
                        <span
                          className="text-xs text-muted-foreground"
                          title={formatDateTime(notification.createdAt)}
                        >
                          {relativeTime(notification.createdAt)}
                        </span>
                        {!notification.readAt && (
                          <span className="h-1.5 w-1.5 rounded-full bg-terracotta" />
                        )}
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-ink">{notification.title}</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                        {notification.body}
                      </p>
                    </>
                  );

                  return (
                    <li
                      key={notification.id}
                      className={cn(
                        "border-l-2 px-5 py-4",
                        SEVERITY_STYLES[notification.severity] ?? SEVERITY_STYLES["info"],
                        notification.readAt ? "" : "bg-secondary/40",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          {target ? (
                            <Link
                              to={target.to}
                              params={target.params as never}
                              onClick={() => {
                                if (!notification.readAt) markRead.mutate(notification.id);
                              }}
                              className="block"
                            >
                              {body}
                            </Link>
                          ) : (
                            body
                          )}
                        </div>
                        {!notification.readAt && (
                          <button
                            onClick={() => markRead.mutate(notification.id)}
                            className="shrink-0 text-xs font-medium text-terracotta hover:underline"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </AsyncSection>
        </Panel>
      </div>
    </>
  );
}
