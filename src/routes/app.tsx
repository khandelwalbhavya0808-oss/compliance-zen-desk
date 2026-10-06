import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { sessionQueryOptions } from "@/lib/api";

export const Route = createFileRoute("/app")({
  /**
   * The route guard. It resolves the session on the server during SSR, so an
   * unauthenticated visitor is redirected before any workspace markup is
   * produced — the interface never renders with data it should not have. The
   * server functions behind each screen check permissions again regardless.
   */
  beforeLoad: async ({ context, location }) => {
    // fetchQuery (unlike ensureQueryData) honors a query marked invalidated,
    // so a session refreshed right after sign-in is actually re-read here
    // instead of returning the stale pre-sign-in cache entry.
    const session = await context.queryClient.fetchQuery(sessionQueryOptions());
    if (!session.authenticated) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
    return { session };
  },
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});
