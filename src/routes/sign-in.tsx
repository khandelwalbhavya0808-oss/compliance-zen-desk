import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { ArrowRight, Mail, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import { ActionButton, TextInput } from "@/components/actions";
import { FormNotice } from "@/components/panels";
import {
  ApiRequestError,
  demoAccessQueryOptions,
  queryKeys,
  useDemoAccess,
  useMagicLink,
  useSignIn,
} from "@/lib/api";
import { ROLE_LABELS, type Role } from "@/shared/types";
import { useQueryClient } from "@tanstack/react-query";

const searchSchema = z.object({ redirect: z.string().optional() });

export const Route = createFileRoute("/sign-in")({
  validateSearch: searchSchema,
  // Prefetched on the server so the sample accounts are in the first paint
  // rather than appearing a moment after hydration.
  loader: ({ context }) => context.queryClient.ensureQueryData(demoAccessQueryOptions()),
  head: () => ({
    meta: [
      { title: "Sign in — Kindred" },
      { name: "description", content: "Sign in to Kindred employment compliance." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SignInPage,
});

function SignInPage() {
  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const demo = useDemoAccess();

  const [mode, setMode] = useState<"password" | "link">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [linkSent, setLinkSent] = useState<{ devLink?: string } | null>(null);

  const signIn = useSignIn({
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.session, refetchType: "all" });
      toast.success("Signed in");
      void navigate({ to: redirect && redirect.startsWith("/app") ? redirect : "/app" });
    },
  });

  const magicLink = useMagicLink();

  const fieldErrors = signIn.error instanceof ApiRequestError ? signIn.error.fieldErrors() : {};

  function submitPassword(event: FormEvent) {
    event.preventDefault();
    signIn.mutate({ email, password });
  }

  function submitMagicLink(event: FormEvent) {
    event.preventDefault();
    magicLink.mutate(
      { email },
      {
        onSuccess: (result) => {
          const payload = result as { devLink?: string };
          setLinkSent(payload.devLink ? { devLink: payload.devLink } : {});
        },
      },
    );
  }

  function fillDemoAccount(account: string) {
    setMode("password");
    setEmail(account);
    setPassword(demo.data?.available ? demo.data.password : "");
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_28rem]">
      <section className="hidden flex-col justify-between border-r border-border bg-cream px-12 py-12 lg:flex">
        <Link to="/" className="font-display text-xl tracking-tight text-ink">
          Kindred<span className="text-terracotta">.</span>
        </Link>

        <div className="max-w-lg">
          <h1 className="font-display text-3xl leading-tight text-ink">
            Know what changed, what it affects, and what to do next.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            Kindred watches the employment-law sources for the countries you employ in, works out
            which contracts a change actually reaches, and puts a drafted revision in front of the
            person who has to sign it off.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-foreground">
            {[
              "Every regulatory change traced back to its published source",
              "Only the contracts a rule genuinely applies to are flagged",
              "No contract version changes without a human approving it",
            ].map((item) => (
              <li key={item} className="flex gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-muted-foreground">
          Employment documents are encrypted at rest and scoped to your organisation.
        </p>
      </section>

      <section className="flex flex-col justify-center px-6 py-12 sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <Link to="/" className="font-display text-lg tracking-tight text-ink lg:hidden">
            Kindred<span className="text-terracotta">.</span>
          </Link>

          <h2 className="mt-6 font-display text-2xl text-ink lg:mt-0">Sign in</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Access your organisation's compliance workspace.
          </p>

          <div className="mt-6 flex gap-1 rounded-md border border-border bg-secondary p-1">
            {(["password", "link"] as const).map((option) => (
              <button
                key={option}
                onClick={() => setMode(option)}
                className={
                  "flex-1 rounded-[4px] px-3 py-1.5 text-sm transition-colors " +
                  (mode === option
                    ? "bg-card font-medium text-ink shadow-sm"
                    : "text-muted-foreground")
                }
              >
                {option === "password" ? "Password" : "Magic link"}
              </button>
            ))}
          </div>

          {mode === "password" ? (
            <form onSubmit={submitPassword} className="mt-5 space-y-4">
              <TextInput
                label="Work email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                {...(fieldErrors["email"] ? { error: fieldErrors["email"] } : {})}
              />
              <TextInput
                label="Password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                {...(fieldErrors["password"] ? { error: fieldErrors["password"] } : {})}
              />
              <FormNotice error={signIn.error} />
              <ActionButton
                type="submit"
                variant="primary"
                loading={signIn.isPending}
                className="w-full"
                icon={<ArrowRight className="h-4 w-4" />}
              >
                Sign in
              </ActionButton>
            </form>
          ) : (
            <form onSubmit={submitMagicLink} className="mt-5 space-y-4">
              <TextInput
                label="Work email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                hint="We send a single-use link that expires in 15 minutes."
              />
              <FormNotice error={magicLink.error} />
              <ActionButton
                type="submit"
                variant="primary"
                loading={magicLink.isPending}
                className="w-full"
                icon={<Mail className="h-4 w-4" />}
              >
                Send sign-in link
              </ActionButton>

              {linkSent && (
                <div className="rounded-md border border-sage/30 bg-sage/10 px-3.5 py-3 text-sm text-foreground">
                  <p>If that address belongs to an account, a sign-in link is on its way.</p>
                  {linkSent.devLink && (
                    <p className="mt-2 break-all text-xs text-muted-foreground">
                      No mail provider is configured in this environment, so the link is shown here
                      instead:{" "}
                      <a className="font-medium text-terracotta underline" href={linkSent.devLink}>
                        open sign-in link
                      </a>
                    </p>
                  )}
                </div>
              )}
            </form>
          )}

          <p className="mt-6 text-sm text-muted-foreground">
            No account yet?{" "}
            <Link to="/sign-up" className="font-medium text-terracotta hover:underline">
              Create an organisation
            </Link>
          </p>

          {demo.data?.available && (
            <div className="mt-8 rounded-lg border border-border bg-card p-4">
              <p className="label-caps">Sample organisation</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Northbeam Group is a sample organisation with illustrative contracts. Sign in as any
                role to see how permissions change what you can do.
              </p>
              <ul className="mt-3 space-y-1.5">
                {demo.data.accounts.map((account) => (
                  <li key={account.email}>
                    <button
                      onClick={() => fillDemoAccount(account.email)}
                      className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">{account.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {account.email}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.07em] text-espresso">
                        {ROLE_LABELS[account.role as Role] ?? account.role}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
