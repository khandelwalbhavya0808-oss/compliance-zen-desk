import { dehydrate, hydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { createRouter, type Serializable } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // Route loaders fill the query cache on the server. Sending that cache with
    // the HTML lets the browser's first render use the same data the server
    // rendered with; otherwise it renders without it, and React rejects the
    // server HTML as a hydration mismatch.
    //
    // The cached data are results of server functions, which already reach the
    // browser through this same serializer; React Query only types them as
    // `unknown`, hence the casts.
    dehydrate: () => ({
      queryClientState: dehydrate(queryClient) as unknown as Serializable,
    }),
    hydrate: (dehydrated) => {
      hydrate(queryClient, dehydrated.queryClientState as unknown as DehydratedState);
    },
  });

  return router;
};
