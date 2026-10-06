import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";

import { ActionButton, TextInput } from "@/components/actions";
import { FormNotice } from "@/components/panels";
import { ApiRequestError, queryKeys, useSignUp } from "@/lib/api";

export const Route = createFileRoute("/sign-up")({
  head: () => ({
    meta: [
      { title: "Create an organisation — Kindred" },
      {
        name: "description",
        content: "Set up a Kindred workspace for your organisation's employment compliance.",
      },
    ],
  }),
  component: SignUpPage,
});

function SignUpPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [form, setForm] = useState({ organizationName: "", name: "", email: "", password: "" });

  const signUp = useSignUp({
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.session, refetchType: "all" });
      toast.success("Organisation created");
      void navigate({ to: "/app" });
    },
  });

  const fieldErrors = signUp.error instanceof ApiRequestError ? signUp.error.fieldErrors() : {};
  const update = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    signUp.mutate(form);
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-background px-6 py-12">
      <div className="mx-auto w-full max-w-md">
        <Link to="/" className="font-display text-lg tracking-tight text-ink">
          Kindred<span className="text-terracotta">.</span>
        </Link>

        <h1 className="mt-6 font-display text-2xl text-ink">Create your organisation</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          You become the owner of the workspace and can invite your HR and legal colleagues
          afterwards. Nothing is shared between organisations.
        </p>

        <form onSubmit={submit} className="mt-7 space-y-4">
          <TextInput
            label="Organisation name"
            required
            value={form.organizationName}
            onChange={update("organizationName")}
            {...(fieldErrors["organizationName"] ? { error: fieldErrors["organizationName"] } : {})}
          />
          <TextInput
            label="Your name"
            required
            autoComplete="name"
            value={form.name}
            onChange={update("name")}
            {...(fieldErrors["name"] ? { error: fieldErrors["name"] } : {})}
          />
          <TextInput
            label="Work email"
            type="email"
            required
            autoComplete="username"
            value={form.email}
            onChange={update("email")}
            {...(fieldErrors["email"] ? { error: fieldErrors["email"] } : {})}
          />
          <TextInput
            label="Password"
            type="password"
            required
            autoComplete="new-password"
            value={form.password}
            onChange={update("password")}
            hint="At least 10 characters, including a number or symbol."
            {...(fieldErrors["password"] ? { error: fieldErrors["password"] } : {})}
          />

          <FormNotice error={signUp.error} />

          <ActionButton
            type="submit"
            variant="primary"
            loading={signUp.isPending}
            className="w-full"
            icon={<ArrowRight className="h-4 w-4" />}
          >
            Create organisation
          </ActionButton>
        </form>

        <p className="mt-6 text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link to="/sign-in" className="font-medium text-terracotta hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
