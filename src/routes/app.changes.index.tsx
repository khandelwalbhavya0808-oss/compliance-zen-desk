import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, RequirePermission } from "@/components/app-shell";
import { ActionButton } from "@/components/actions";
import { AsyncSection, EmptyState, Panel } from "@/components/panels";
import {
  ChangeBadge,
  ChangeKindTag,
  CountryTag,
  SeverityBadge,
  VerificationBadge,
} from "@/components/status";
import { formatDate } from "@/lib/format";
import { Deadline } from "@/components/time";
import { useChanges, changesQueryOptions, useRunMonitoring } from "@/lib/api";
import { CHANGE_STATUS_LABELS, type ChangeStatus } from "@/shared/types";

export const Route = createFileRoute("/app/changes/")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(changesQueryOptions({ relevantOnly: true })),
  head: () => ({
    meta: [
      { title: "Legal changes — Kindred" },
      {
        name: "description",
        content:
          "Detected employment-law changes with effective dates, severity, affected contracts and review status.",
      },
    ],
  }),
  component: Changes,
});

const FILTERS: Array<{ key: "all" | ChangeStatus; label: string }> = [
  { key: "all", label: "All" },
  { key: "action_required", label: CHANGE_STATUS_LABELS.action_required },
  { key: "in_review", label: CHANGE_STATUS_LABELS.in_review },
  { key: "resolved", label: CHANGE_STATUS_LABELS.resolved },
  { key: "monitoring", label: CHANGE_STATUS_LABELS.monitoring },
];

function Changes() {
  const [status, setStatus] = useState<"all" | ChangeStatus>("all");
  const [relevantOnly, setRelevantOnly] = useState(true);

  const changes = useChanges({
    ...(status === "all" ? {} : { status }),
    ...(relevantOnly ? { relevantOnly: true } : {}),
  });
  const runMonitoring = useRunMonitoring();

  function check() {
    runMonitoring.mutate(undefined, {
      onSuccess: (result) =>
        result.changesFound > 0
          ? toast.success(
              `${result.changesFound} new change${result.changesFound === 1 ? "" : "s"} detected`,
              {
                description: `${result.issuesCreated} contract${result.issuesCreated === 1 ? "" : "s"} affected.`,
              },
            )
          : toast("No new changes", { description: `${result.sourcesChecked} sources checked.` }),
      onError: () => toast.error("The monitoring check could not complete"),
    });
  }

  return (
    <>
      <PageHeader
        eyebrow="Regulatory monitoring"
        title="Legal changes"
        description="Employment-law changes detected across the countries you employ in. Open one to see what it affects and the drafted wording."
        actions={
          <RequirePermission permission="regulatory:run_monitor">
            <ActionButton
              variant="secondary"
              loading={runMonitoring.isPending}
              onClick={check}
              icon={<RefreshCw className="h-4 w-4" />}
            >
              Check sources now
            </ActionButton>
          </RequirePermission>
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map((filter) => (
            <button
              key={filter.key}
              onClick={() => setStatus(filter.key)}
              className={
                "rounded-md border px-3 py-1.5 text-sm transition-colors " +
                (status === filter.key
                  ? "border-espresso bg-espresso text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:bg-accent")
              }
            >
              {filter.label}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={relevantOnly}
              onChange={(event) => setRelevantOnly(event.target.checked)}
              className="h-4 w-4 rounded border-border accent-terracotta"
            />
            Only countries I employ in
          </label>
        </div>

        <Panel className="mt-6">
          <div className="hidden grid-cols-[1.7fr_0.8fr_0.9fr_0.8fr_0.9fr] gap-4 border-b border-border bg-secondary/60 px-5 py-2.5 lg:grid">
            {["Change", "Detected", "Effective", "Affects", "Status"].map((heading) => (
              <span key={heading} className="label-caps">
                {heading}
              </span>
            ))}
          </div>

          <AsyncSection
            query={changes}
            isEmpty={(data) => data.length === 0}
            empty={
              <EmptyState
                title="No changes in this state"
                description="Changes appear here as soon as a monitored source publishes them."
              />
            }
          >
            {(rows) => (
              <ul className="divide-y divide-border">
                {rows.map((change) => (
                  <li key={change.id}>
                    <Link
                      to="/app/changes/$changeId"
                      params={{ changeId: change.id }}
                      className="group grid gap-3 px-5 py-4 transition-colors hover:bg-secondary/50 lg:grid-cols-[1.7fr_0.8fr_0.9fr_0.8fr_0.9fr] lg:items-center lg:gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-3">
                          <CountryTag
                            code={change.countryCode}
                            name={change.countryName}
                            subdivision={change.subdivisionScope ? change.scopeLabel : null}
                          />
                          <SeverityBadge severity={change.severity} />
                          <ChangeKindTag kind={change.changeKind} />
                          <VerificationBadge status={change.verificationStatus} />
                        </div>
                        <p className="mt-1.5 font-display text-base text-ink">{change.topic}</p>
                        <p className="mt-1 max-w-lg text-sm leading-relaxed text-muted-foreground">
                          {change.description}
                        </p>
                      </div>
                      <span className="text-sm text-muted-foreground">
                        <span className="label-caps mr-2 lg:hidden">Detected</span>
                        {formatDate(change.detectedAt)}
                      </span>
                      <span className="text-sm text-foreground">
                        <span className="label-caps mr-2 lg:hidden">Effective</span>
                        {change.changeKind === "baseline"
                          ? "In force"
                          : change.effectiveDate
                            ? formatDate(change.effectiveDate)
                            : "Not stated"}
                        {change.changeKind !== "baseline" && change.effectiveDate && (
                          <span className="block text-xs text-muted-foreground">
                            <Deadline value={change.effectiveDate} />
                          </span>
                        )}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {change.verificationStatus === "retrieved" ? (
                          "Not assessed"
                        ) : change.contractImpact === "process_only" ? (
                          "No contract change"
                        ) : (
                          <>
                            {change.affectedContracts} contract
                            {change.affectedContracts === 1 ? "" : "s"}
                            <span className="block text-xs">
                              {change.affectedEmployees} employee
                              {change.affectedEmployees === 1 ? "" : "s"}
                            </span>
                          </>
                        )}
                      </span>
                      <span className="flex items-center justify-between gap-3">
                        <ChangeBadge status={change.status} />
                        <ArrowRight className="hidden h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 lg:block" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </AsyncSection>
        </Panel>
      </div>
    </>
  );
}
