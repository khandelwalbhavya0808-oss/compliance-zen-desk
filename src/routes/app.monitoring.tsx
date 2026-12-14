import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, RequirePermission } from "@/components/app-shell";
import { ActionButton } from "@/components/actions";
import { AsyncSection, DefinitionRow, EmptyState, Panel, PanelBody } from "@/components/panels";
import { CountryTag, InlineNote } from "@/components/status";
import { formatDate, humanize } from "@/lib/format";
import { DateTime, RelativeTime } from "@/components/time";
import {
  AUTHORITY_TYPE_LABELS,
  JURISDICTION_LEVEL_LABELS,
  RETRIEVAL_METHOD_LABELS,
  SOURCE_VERIFICATION_LABELS,
  subdivisionName,
} from "@/shared/jurisdictions";
import { CLAUSE_CATEGORY_LABELS, type ClauseCategory } from "@/shared/types";
import { monitoringQueryOptions, useMonitoringStatus, useRunMonitoring } from "@/lib/api";

export const Route = createFileRoute("/app/monitoring")({
  loader: ({ context }) => context.queryClient.ensureQueryData(monitoringQueryOptions()),
  head: () => ({
    meta: [
      { title: "Regulatory monitoring — Kindred" },
      {
        name: "description",
        content:
          "The legal sources Kindred watches, when each was last checked, and what every check found.",
      },
    ],
  }),
  component: Monitoring,
});

const SOURCE_TYPE_LABELS: Record<string, string> = {
  ...AUTHORITY_TYPE_LABELS,
  case_law: "Case law",
};

const MONITORING_LABELS: Record<string, string> = {
  automated: "Automated check",
  manual: "Manual review",
  sample_feed: "Sample feed",
};

function label<T extends string>(labels: Record<T, string>, value: string | null): string {
  if (!value) return "—";
  return (labels as Record<string, string>)[value] ?? humanize(value);
}

/** The honest one-line state of a source: read, failed, or reviewed by a person. */
function SourceState({
  lastStatus,
  monitoringStatus,
  lastCheckedAt,
}: {
  lastStatus: string | null;
  monitoringStatus: string | null;
  lastCheckedAt: string | null;
}) {
  if (lastStatus === "error") {
    return <span className="font-semibold text-terracotta">Last check failed</span>;
  }
  if (monitoringStatus === "manual" || lastStatus === "manual_review") {
    return <span className="text-muted-foreground">Manual review — not checked automatically</span>;
  }
  if (!lastCheckedAt) return <span className="text-muted-foreground">Not checked yet</span>;
  return (
    <span className="text-muted-foreground">
      Checked <RelativeTime value={lastCheckedAt} />
    </span>
  );
}

function SourceFact({ term, value, wide }: { term: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : undefined}>
      <dt className="inline text-muted-foreground">{term}: </dt>
      <dd className="inline text-foreground">{value}</dd>
    </div>
  );
}

function Monitoring() {
  const status = useMonitoringStatus();
  const run = useRunMonitoring();

  return (
    <>
      <PageHeader
        eyebrow="Regulatory monitoring"
        title="Sources and checks"
        description="Kindred monitors a small number of jurisdictions properly rather than claiming global coverage. Each source is checked on a schedule, and every check is recorded."
        actions={
          <RequirePermission permission="regulatory:run_monitor">
            <ActionButton
              variant="primary"
              loading={run.isPending}
              onClick={() =>
                run.mutate(undefined, {
                  onSuccess: (result) => {
                    if (result.sourcesFailed > 0) {
                      toast.warning(
                        `${result.sourcesFailed} source${result.sourcesFailed === 1 ? "" : "s"} could not be checked`,
                        {
                          description:
                            "Failed checks are recorded below and are not treated as “no change”.",
                        },
                      );
                    }
                    toast.success(
                      result.changesFound > 0
                        ? `${result.changesFound} new record${result.changesFound === 1 ? "" : "s"} stored`
                        : "No new publications",
                      {
                        description: `${result.sourcesChecked} read automatically · ${result.sourcesManual} reviewed manually · ${result.issuesCreated} contract issue${result.issuesCreated === 1 ? "" : "s"} opened.`,
                      },
                    );
                  },
                  onError: (error) => toast.error(error.message),
                })
              }
              icon={<RefreshCw className="h-4 w-4" />}
            >
              Check all sources
            </ActionButton>
          </RequirePermission>
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <AsyncSection query={status} empty={null} loadingLabel="Loading monitoring status">
          {(data) => (
            <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
              <div className="space-y-6">
                <Panel
                  title="Trusted sources"
                  description="Official sources only. Sources with an API are checked automatically; the rest are reviewed manually and shown as such."
                >
                  {data.sources.length === 0 ? (
                    <EmptyState title="No sources registered" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.sources.map((source) => (
                        <li key={source.id} className="px-5 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <CountryTag
                                code={source.countryCode}
                                name={source.countryName}
                                subdivision={source.subdivisionName}
                              />
                              <p className="mt-1.5 text-sm font-medium text-ink">
                                {source.sourceName}
                              </p>
                              <a
                                href={source.sourceUrl}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-terracotta"
                              >
                                {source.sourceUrl}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                            <div className="text-right">
                              <p className="text-xs text-muted-foreground">
                                {label(
                                  SOURCE_TYPE_LABELS,
                                  source.authorityType ?? source.sourceType,
                                )}
                              </p>
                              <p className="mt-1 text-xs">
                                <SourceState
                                  lastStatus={source.lastStatus}
                                  monitoringStatus={source.monitoringStatus}
                                  lastCheckedAt={source.lastCheckedAt}
                                />
                              </p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                {source.changesTracked} record
                                {source.changesTracked === 1 ? "" : "s"} stored
                              </p>
                            </div>
                          </div>

                          <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
                            <SourceFact
                              term="Level"
                              value={label(JURISDICTION_LEVEL_LABELS, source.jurisdictionLevel)}
                            />
                            <SourceFact
                              term="Retrieval"
                              value={label(RETRIEVAL_METHOD_LABELS, source.retrievalMethod)}
                            />
                            <SourceFact
                              term="Monitoring"
                              value={label(MONITORING_LABELS, source.monitoringStatus)}
                            />
                            <SourceFact
                              term="Last success"
                              value={
                                source.lastSuccessAt ? (
                                  <DateTime value={source.lastSuccessAt} />
                                ) : (
                                  "—"
                                )
                              }
                            />
                            <SourceFact
                              term="Last change"
                              value={
                                source.lastChangeAt ? <DateTime value={source.lastChangeAt} /> : "—"
                              }
                            />
                            <SourceFact
                              term="Verified"
                              value={
                                source.verificationStatus
                                  ? `${label(SOURCE_VERIFICATION_LABELS, source.verificationStatus)}${
                                      source.lastVerifiedAt
                                        ? ` · ${formatDate(source.lastVerifiedAt)}`
                                        : ""
                                    }`
                                  : "—"
                              }
                            />
                            {source.legalCategories.length > 0 && (
                              <SourceFact
                                term="Covers"
                                value={source.legalCategories
                                  .map(
                                    (category) =>
                                      CLAUSE_CATEGORY_LABELS[category as ClauseCategory] ??
                                      humanize(category),
                                  )
                                  .join(", ")}
                                wide
                              />
                            )}
                          </dl>

                          {source.lastStatus === "error" && source.lastError && (
                            <p className="mt-2 rounded-md border border-terracotta/30 bg-terracotta/10 px-3 py-2 font-mono text-[11px] text-terracotta">
                              {source.lastError}
                            </p>
                          )}
                          {source.accessNotes && (
                            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                              {source.accessNotes}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="Check history">
                  {data.runs.length === 0 ? (
                    <EmptyState title="No checks recorded yet" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.runs.map((entry) => (
                        <li
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm text-foreground">
                              <DateTime value={entry.startedAt} />
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Triggered by {entry.triggeredBy ?? "scheduler"}
                            </p>
                            {entry.sourcesFailed > 0 && (
                              <p className="mt-0.5 text-xs font-semibold text-terracotta">
                                {entry.sourcesFailed} source{entry.sourcesFailed === 1 ? "" : "s"}{" "}
                                failed
                              </p>
                            )}
                          </div>
                          <div className="text-right text-xs text-muted-foreground">
                            <p>
                              <span className="font-mono font-semibold text-ink">
                                {entry.changesFound}
                              </span>{" "}
                              record
                              {entry.changesFound === 1 ? "" : "s"} stored
                            </p>
                            <p>
                              <span className="font-mono font-semibold text-ink">
                                {entry.issuesCreated}
                              </span>{" "}
                              issue
                              {entry.issuesCreated === 1 ? "" : "s"} opened
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <aside className="space-y-6">
                <Panel title="Analysis engine">
                  <PanelBody>
                    <dl className="space-y-3">
                      <DefinitionRow label="Provider" value={data.engine.primary} />
                      <DefinitionRow label="Model" value={data.engine.model} />
                      <DefinitionRow label="Prompt version" value={data.engine.promptVersion} />
                    </dl>
                    <p className="mt-4 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
                      {data.engine.modelConfigured
                        ? "Drafts are produced by a language model against a structured prompt and validated before being stored. If a response fails validation, the jurisdiction rule pack's own remediation is used instead."
                        : "No language model is configured, so every draft comes from the jurisdiction rule pack's own remediation. Set ANTHROPIC_API_KEY to enable model drafting."}
                    </p>
                  </PanelBody>
                </Panel>

                <Panel
                  title="Coverage by jurisdiction"
                  description="Only verified rules are run against contracts. Unverified topics are listed so the gap is visible."
                >
                  <ul className="divide-y divide-border">
                    {data.coverage
                      .filter((pack) => ["IN", "US", "GB"].includes(pack.countryCode))
                      .map((pack) => (
                        <li key={pack.countryCode} className="px-5 py-4">
                          <CountryTag code={pack.countryCode} name={pack.countryName} />
                          <p className="label-caps mt-3">Active rules</p>
                          <ul className="mt-1.5 space-y-1">
                            {pack.activeRules.map((rule) => (
                              <li
                                key={rule.key}
                                className="text-xs leading-relaxed text-foreground"
                              >
                                {rule.topic}
                                <span className="text-muted-foreground">
                                  {" "}
                                  ·{" "}
                                  {rule.jurisdictions
                                    .map((code) => subdivisionName(code) ?? code)
                                    .join(", ")}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <p className="label-caps mt-3">Not yet verified</p>
                          <ul className="mt-1.5 space-y-1">
                            {pack.pendingTopics.map((topic) => (
                              <li
                                key={topic.key}
                                className="text-xs leading-relaxed text-muted-foreground"
                              >
                                {topic.topic}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                  </ul>
                </Panel>

                <Panel title="How coverage grows">
                  <PanelBody>
                    <InlineNote>
                      A jurisdiction is added as a rule pack: its trusted sources, the verified
                      provisions, the test for which contracts each rule reaches, and the wording
                      that satisfies it. Rules are scoped to the level they come from, so a state or
                      nation rule never reaches an employee elsewhere.
                    </InlineNote>
                  </PanelBody>
                </Panel>
              </aside>
            </div>
          )}
        </AsyncSection>
      </div>
    </>
  );
}
