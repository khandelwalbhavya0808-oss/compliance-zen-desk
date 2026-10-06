import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";

import { consumeMagicLinkFn } from "@/api/auth";
import { ApiRequestError, queryKeys, unwrap } from "@/lib/api";
import { ActionButton } from "@/components/actions";

export const Route = createFileRoute("/sign-in/link")({
  validateSearch: z.object({ token: z.string().optional() }),
  head: () => ({
    meta: [{ title: "Signing in — Kindred" }, { name: "robots", content: "noindex" }],
  }),
  component: MagicLinkPage,
});

function MagicLinkPage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const attempted = useRef(false);

  const consume = useMutation({
    mutationFn: async (value: string) =>
      unwrap(await consumeMagicLinkFn({ data: { token: value } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.session, refetchType: "all" });
      void navigate({ to: "/app" });
    },
  });

  // A magic-link token is single-use, so this must fire exactly once even
  // through React's development double-invoke.
  useEffect(() => {
    if (!token || attempted.current) return;
    attempted.current = true;
    consume.mutate(token);
  }, [token, consume]);

  const failed = !token || consume.isError;
  const message =
    consume.error instanceof ApiRequestError
      ? consume.error.message
      : "That sign-in link is no longer valid. Request a new one.";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-sm text-center">
        <Link to="/" className="font-display text-lg tracking-tight text-ink">
          Kindred<span className="text-terracotta">.</span>
        </Link>

        {failed ? (
          <>
            <h1 className="mt-6 font-display text-xl text-ink">Sign-in link not accepted</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{message}</p>
            <ActionButton
              variant="primary"
              className="mt-6 w-full"
              onClick={() => void navigate({ to: "/sign-in" })}
            >
              Back to sign in
            </ActionButton>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto mt-8 h-5 w-5 animate-spin text-muted-foreground" />
            <p className="mt-3 text-sm text-muted-foreground">Signing you in…</p>
          </>
        )}
      </div>
    </div>
  );
}
