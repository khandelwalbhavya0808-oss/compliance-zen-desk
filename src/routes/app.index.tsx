import { useState, type ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, FileText, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, RequirePermission } from "@/components/app-shell";
import { ActionButton } from "@/components/actions";
import { AsyncSection, EmptyState, Panel, StatTile } from "@/components/panels";
import {
  ChangeBadge,
  CountryTag,
  DemoTag,
  IssueBadge,
  MonitoringTag,
  SeverityBadge,
} from "@/components/status";
import { formatDate } from "@/lib/format";
import { Effect, RelativeTime } from "@/components/time";
import { useNow } from "@/hooks/use-now";
import {
  useCreateSampleContract,
  useOverview,
  overviewQueryOptions,
  useRemoveSampleData,
  useRunMonitoring,
} from "@/lib/api";

export const Route = createFileRoute("/app/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(overviewQueryOptions()),
  head: () => ({
    meta: [
      { title: "Compliance overview — Kindred" },
      {
        name: "description",
        content:
          "Compliance status across every country you employ in: changes requiring review, affected contracts and pending approvals.",
      },
    ],
  }),
  component: Overview,
});

function Overview() {
  const now = useNow();
  const overview = useOverview();
  const runMonitoring = useRunMonitoring();
  const createSample = useCreateSampleContract();
  const navigate = useNavigate();

  function trySample() {
    createSample.mutate(undefined, {
      onSuccess: (result) => {
        toast.success(
          result.created ? "Sample contract checked" : "The sample contract is already set up",
          {
            description: `${result.issuesOpened} issue${result.issuesOpened === 1 ? "" : "s"} found against the verified UK rules. This is sample data — remove it from the overview when you are done.`,
          },
        );
        if (result.issueId) {
          void navigate({ to: "/app/issues/$issueId", params: { issueId: result.issueId } });
        } else {
          void navigate({
            to: "/app/contracts/$contractId",
            params: { contractId: result.contractId },
          });
        }
      },
      onError: (error) => toast.error(error.message),
    });
  }

  function check() {
    runMonitoring.mutate(undefined, {
      onSuccess: (result) => {
        if (result.sourcesFailed > 0) {
          toast.warning(
            `${result.sourcesFailed} source${result.sourcesFailed === 1 ? "" : "s"} could not be checked`,
            {
              description:
                "A failed check is not treated as “no change”. See Monitoring for the error.",
            },
          );
        }
        if (result.changesFound === 0) {
          toast("No new changes", {
            description: `${result.sourcesChecked} sources read, nothing new published. ${result.sourcesManual} sources are reviewed manually.`,
          });
          return;
        }
        toast.success(
          `${result.changesFound} new change${result.changesFound === 1 ? "" : "s"} detected`,
          {
            description:
              result.issuesCreated > 0
                ? `${result.issuesCreated} contract${result.issuesCreated === 1 ? "" : "s"} need a decision.`
                : "No contracts are affected.",
          },
        );
      },
      onError: () => toast.error("The monitoring check could not complete"),
    });
  }

  return (
    <>
      <PageHeader
        eyebrow={
          // Today's date depends on when and where the page renders, so it
          // waits for the browser; "Today" keeps the first paint stable.
          now === null
            ? "Today"
            : new Date(now).toLocaleDateString("en-GB", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              })
        }
        title="Compliance overview"
        description="What changed, what it affects, and what needs a decision."
        actions={
          <RequirePermission permission="regulatory:run_monitor">
            <ActionButton
              variant="secondary"
              loading={runMonitoring.isPending}
              onClick={check}
              icon={<RefreshCw className="h-4 w-4" />}
            >
              Run monitoring check
            </ActionButton>
          </RequirePermission>
        }
      />

      <div className="space-y-8 px-5 py-8 sm:px-8">
        <AsyncSection query={overview} empty={null} loadingLabel="Loading your compliance position">
          {(data) => (
            <div className="space-y-8">
              {data.sample && <SampleNotice issueId={data.sample.issueId} />}
              <section className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
                {/* Leads with the count and what's left to do, not a bare percentage —
                    a first-time HR user should read a to-do list, not a grade. */}
                {/* Unassessed contracts are reported separately, never counted as a pass. */}
                <StatTile
                  label="No open issues"
                  value={`${data.compliantContracts} of ${data.activeContracts}`}
                  tone={
                    data.contractsAffected === 0 && data.notAssessedContracts === 0
                      ? "sage"
                      : undefined
                  }
                  sub={
                    [
                      data.contractsAffected > 0
                        ? `${data.contractsAffected} need${data.contractsAffected === 1 ? "s" : ""} a decision`
                        : null,
                      data.notAssessedContracts > 0
                        ? `${data.notAssessedContracts} not assessed`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Nothing outstanding"
                  }
                />
                <StatTile
                  label="Changes needing review"
                  value={String(data.changesRequiringReview)}
                  tone={data.changesRequiringReview > 0 ? "terracotta" : "sage"}
                  sub={
                    data.nextEffectiveDate
                      ? `Earliest deadline ${formatDate(data.nextEffectiveDate)}`
                      : "No deadlines pending"
                  }
                />
                <StatTile
                  label="Contracts affected"
                  value={String(data.contractsAffected)}
                  tone={data.contractsAffected > 0 ? "ochre" : undefined}
                  sub={`${data.openIssues} open compliance issue${data.openIssues === 1 ? "" : "s"}`}
                />
                <StatTile
                  label="Countries monitored"
                  value={`${data.countriesMonitored} of ${data.countriesWithEmployees}`}
                  sub={`${data.employeesCovered} employees covered`}
                />
              </section>

              <section className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
                <Panel
                  title="Needs your decision"
                  action={
                    <Link
                      to="/app/changes"
                      className="text-sm font-medium text-terracotta hover:underline"
                    >
                      All changes
                    </Link>
                  }
                >
                  {data.attention.length === 0 ? (
                    <EmptyState
                      title="Nothing is waiting on you"
                      description="Every detected change has either been resolved or does not affect a contract you hold."
                    />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.attention.map((change) => (
                        <li key={change.id}>
                          <Link
                            to="/app/changes/$changeId"
                            params={{ changeId: change.id }}
                            className="group flex flex-wrap items-start gap-4 px-5 py-4 transition-colors hover:bg-secondary/60"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-3">
                                <CountryTag code={change.countryCode} name={change.countryName} />
                                <SeverityBadge severity={change.severity} />
                              </div>
                              <p className="mt-2 font-display text-base text-ink">{change.topic}</p>
                              <p className="mt-1 max-w-xl text-sm leading-relaxed text-muted-foreground">
                                {change.description}
                              </p>
                              <p className="mt-2 text-xs text-muted-foreground">
                                <Effect change={change} /> · {change.affectedContracts} contract
                                {change.affectedContracts === 1 ? "" : "s"} ·{" "}
                                {change.affectedEmployees} employee
                                {change.affectedEmployees === 1 ? "" : "s"}
                              </p>
                            </div>
                            <div className="flex items-center gap-3">
                              <ChangeBadge status={change.status} />
                              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <div className="space-y-6">
                  <Panel
                    title="Review queue"
                    action={
                      <Link
                        to="/app/issues"
                        className="text-sm font-medium text-terracotta hover:underline"
                      >
                        Open queue
                      </Link>
                    }
                  >
                    {data.reviewQueue.length === 0 ? (
                      <EmptyState
                        title="The queue is clear"
                        description="No contracts have an open issue."
                      />
                    ) : (
                      <ul className="divide-y divide-border">
                        {data.reviewQueue.map((issue) => (
                          <li key={issue.id}>
                            <Link
                              to="/app/issues/$issueId"
                              params={{ issueId: issue.id }}
                              className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-secondary/50"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-ink">
                                  {issue.employeeName}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {issue.countryName} · {issue.clauseHeading}
                                </span>
                              </span>
                              <IssueBadge status={issue.status} />
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>

                  <Panel title="Monitoring">
                    <dl className="divide-y divide-border">
                      <Metric
                        label="Last source check"
                        value={<RelativeTime value={data.lastMonitoringRunAt} />}
                      />
                      <Metric label="Open compliance issues" value={String(data.openIssues)} />
                      <Metric label="Awaiting approval" value={String(data.pendingApprovals)} />
                      <Metric
                        label="Next effective date"
                        value={data.nextEffectiveDate ? formatDate(data.nextEffectiveDate) : "—"}
                      />
                    </dl>
                    <div className="rule-top px-5 py-3">
                      <Link
                        to="/app/monitoring"
                        className="text-sm font-medium text-terracotta hover:underline"
                      >
                        Sources and check history
                      </Link>
                    </div>
                  </Panel>
                </div>
              </section>

              <Panel
                title="Where you employ people"
                description="Countries with an active rule pack are checked on every monitoring run."
              >
                {data.coverage.length === 0 ? (
                  <EmptyState
                    title="No employees yet"
                    description="Add employees and upload their contracts to start monitoring."
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Link
                          to="/app/employees"
                          className="rounded-md bg-espresso px-4 py-2 text-sm font-medium text-primary-foreground"
                        >
                          Add employees
                        </Link>
                        <RequirePermission permission="employees:write">
                          <RequirePermission permission="contracts:upload">
                            <ActionButton
                              variant="secondary"
                              loading={createSample.isPending}
                              onClick={trySample}
                              icon={<FileText className="h-4 w-4" />}
                            >
                              Try it with a sample UK contract
                            </ActionButton>
                          </RequirePermission>
                        </RequirePermission>
                      </div>
                    }
                  />
                ) : (
                  <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
                    {data.coverage.map((country) => (
                      <div key={country.code} className="bg-card px-5 py-4">
                        <div className="flex items-center justify-between gap-3">
                          <CountryTag code={country.code} name={country.name} />
                          {country.openIssues > 0 && (
                            <span className="text-xs font-semibold text-terracotta">
                              {country.openIssues} open
                            </span>
                          )}
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                          {country.employees} employee{country.employees === 1 ? "" : "s"} ·{" "}
                          {country.contracts} contract{country.contracts === 1 ? "" : "s"}
                        </p>
                        {country.subdivisions.length > 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {country.subdivisions
                              .map((subdivision) => `${subdivision.name} ${subdivision.employees}`)
                              .join(" · ")}
                          </p>
                        )}
                        <div className="mt-1.5">
                          <MonitoringTag monitored={country.monitored} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            </div>
          )}
        </AsyncSection>
      </div>
    </>
  );
}

function Metric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-5 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm font-semibold text-ink">{value}</dd>
    </div>
  );
}

/**
 * Shown while the guided first run's sample is in the workspace: what it is,
 * where its finding is, and a one-step way to take it out again.
 */
function SampleNotice({ issueId }: { issueId: string | null }) {
  const remove = useRemoveSampleData();
  const [confirming, setConfirming] = useState(false);

  function confirmRemove() {
    remove.mutate(undefined, {
      onSuccess: () => {
        setConfirming(false);
        toast.success("Sample data removed", {
          description: "The sample employee, contract, file and its issues have been deleted.",
        });
      },
      onError: (error) => toast.error(error.message),
    });
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card px-5 py-4">
      <div className="max-w-2xl space-y-1.5">
        <DemoTag />
        <p className="text-sm leading-relaxed text-foreground">
          This workspace includes one sample employee, Alex Morgan, and a sample UK contract,
          checked by the same rules as your own uploads. They are not your staff.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {issueId && (
          <Link
            to="/app/issues/$issueId"
            params={{ issueId }}
            className="text-sm font-medium text-terracotta hover:underline"
          >
            Open the sample finding
          </Link>
        )}
        <RequirePermission permission="employees:write">
          {confirming ? (
            <>
              <ActionButton variant="danger" loading={remove.isPending} onClick={confirmRemove}>
                Remove sample employee and contract
              </ActionButton>
              <ActionButton
                variant="quiet"
                disabled={remove.isPending}
                onClick={() => setConfirming(false)}
              >
                Keep it
              </ActionButton>
            </>
          ) : (
            <ActionButton variant="secondary" onClick={() => setConfirming(true)}>
              Remove sample data
            </ActionButton>
          )}
        </RequirePermission>
      </div>
    </section>
  );
}
