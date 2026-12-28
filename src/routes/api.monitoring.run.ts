/**
 * POST /api/monitoring/run — runs a scheduled monitoring pass for an external
 * scheduler. Authenticated by `Authorization: Bearer $MONITOR_TRIGGER_SECRET`;
 * refuses every request while that variable is unset. See
 * src/server/compliance/scheduler.ts.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/monitoring/run")({
  server: {
    handlers: {
      // Without this, a GET would fall through to the app shell and answer 200.
      GET: () =>
        new Response(JSON.stringify({ error: "method_not_allowed", message: "Use POST." }), {
          status: 405,
          headers: { allow: "POST", "content-type": "application/json" },
        }),
      POST: async ({ request }) => {
        // Imported inside the handler so server code never reaches the client bundle.
        const [{ handleMonitorTriggerRequest }, { env }, { getRequestIP }] = await Promise.all([
          import("@/server/compliance/scheduler"),
          import("@/server/core/env"),
          import("@tanstack/react-start/server"),
        ]);
        return handleMonitorTriggerRequest(request, {
          secret: env.monitorTriggerSecret,
          clientKey: getRequestIP({ xForwardedFor: true }) ?? "unknown",
        });
      },
    },
  },
});
