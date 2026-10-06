import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { SiteLayout } from "@/components/site-chrome";
import { ActionButton, TextInput, TextareaInput } from "@/components/actions";
import { FormNotice } from "@/components/panels";
import { requestDemoFn } from "@/api/public";
import { ApiRequestError, unwrap } from "@/lib/api";

export const Route = createFileRoute("/demo")({
  head: () => ({
    meta: [
      { title: "Book a demo — Kindred employment compliance" },
      {
        name: "description",
        content:
          "Walk through Kindred with your own jurisdictions and contract types in a 30-minute guided session.",
      },
      { property: "og:title", content: "Book a demo — Kindred" },
      {
        property: "og:description",
        content: "Walk through the full compliance loop with your own jurisdictions.",
      },
    ],
  }),
  component: DemoPage,
});

interface DemoRequestResult {
  id: string;
  notified: boolean;
  destination: string;
}

function DemoPage() {
  const [form, setForm] = useState({ name: "", email: "", company: "", countries: "" });
  const [result, setResult] = useState<DemoRequestResult | null>(null);

  const request = useMutation({
    mutationFn: async (data: {
      name: string;
      email: string;
      company: string;
      countries?: string;
    }) => unwrap(await requestDemoFn({ data })),
  });

  const fieldErrors = request.error instanceof ApiRequestError ? request.error.fieldErrors() : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    request.mutate(
      {
        name: form.name,
        email: form.email,
        company: form.company,
        ...(form.countries.trim() ? { countries: form.countries.trim() } : {}),
      },
      {
        onSuccess: (payload) => {
          setResult(payload as DemoRequestResult);
          toast.success("Request received");
        },
        onError: (error) => toast.error(error.message),
      },
    );
  }

  return (
    <SiteLayout>
      <section className="mx-auto grid max-w-6xl gap-12 px-5 py-14 sm:px-8 lg:grid-cols-[1fr_1.1fr] lg:py-20">
        <div>
          <p className="label-caps">Book a demo</p>
          <h1 className="mt-3 font-display text-4xl leading-[1.1] text-ink">
            Thirty minutes, your jurisdictions, your contract types.
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground">
            We'll load a sample of the countries you employ in and walk the full loop: a detected
            change, the contracts it touches, and the drafted replacement clause going through
            review.
          </p>
          <ul className="mt-8 space-y-3 border-t border-border pt-6">
            {[
              "Bring one contract template — we'll run it through clause extraction live",
              "Includes a walkthrough of the audit trail for legal teams",
              "No installation; contracts can stay in your systems during evaluation",
            ].map((item) => (
              <li key={item} className="text-sm leading-relaxed text-muted-foreground">
                {item}
              </li>
            ))}
          </ul>

          <p className="mt-8 border-t border-border pt-6 text-sm leading-relaxed text-muted-foreground">
            In a hurry?{" "}
            <Link to="/sign-in" className="font-medium text-terracotta hover:underline">
              Open the sample workspace
            </Link>{" "}
            and click through the same workflow yourself.
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card p-7 sm:p-9">
          {result ? (
            <div>
              <h2 className="font-display text-2xl text-ink">Request received</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {result.notified
                  ? `Your enquiry has been sent to ${result.destination}. We'll come back to you at ${form.email}.`
                  : `Your enquiry is recorded and queued. No mail provider is configured in this environment, so it is waiting in the outbox rather than in an inbox.`}
              </p>
              <p className="mt-4 font-mono text-xs text-muted-foreground">Reference {result.id}</p>
              <ActionButton
                variant="secondary"
                className="mt-6"
                onClick={() => {
                  setResult(null);
                  setForm({ name: "", email: "", company: "", countries: "" });
                }}
              >
                Send another
              </ActionButton>
            </div>
          ) : (
            <form className="space-y-5" onSubmit={submit}>
              <h2 className="font-display text-xl text-ink">Request a walkthrough</h2>

              <TextInput
                label="Full name"
                required
                autoComplete="name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                {...(fieldErrors["name"] ? { error: fieldErrors["name"] } : {})}
              />
              <TextInput
                label="Work email"
                type="email"
                required
                autoComplete="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
                {...(fieldErrors["email"] ? { error: fieldErrors["email"] } : {})}
              />
              <TextInput
                label="Company"
                required
                autoComplete="organization"
                value={form.company}
                onChange={(event) => setForm({ ...form, company: event.target.value })}
                {...(fieldErrors["company"] ? { error: fieldErrors["company"] } : {})}
              />
              <TextareaInput
                label="Countries you employ in"
                rows={3}
                value={form.countries}
                onChange={(event) => setForm({ ...form, countries: event.target.value })}
                placeholder="Germany, Spain, Netherlands…"
              />

              <FormNotice error={request.error} />

              <ActionButton
                type="submit"
                variant="primary"
                loading={request.isPending}
                className="w-full"
              >
                Request demo
              </ActionButton>

              <p className="text-xs leading-relaxed text-muted-foreground">
                We only ask for what's needed to prepare the session. Your details are stored to
                answer this enquiry and nothing else.
              </p>
            </form>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}
