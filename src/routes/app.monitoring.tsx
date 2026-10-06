import { createFileRoute } from "@tanstack/react-router";
import { ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, RequirePermission } from "@/components/app-shell";
import { ActionButton } from "@/components/actions";
import { AsyncSection, DefinitionRow, EmptyState, Panel, PanelBody } from "@/components/panels";
import { CountryTag, InlineNote } from "@/components/status";
import { formatDateTime, humanize, relativeTime } from "@/lib/format";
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
  official_gazette: "Official gazette",
  regulator: "Regulator",
  case_law: "Case law",
  curated: "Curated feed",
};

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
                  onSuccess: (result) =>
                    toast.success(
                      result.changesFound > 0
                        ? `${result.changesFound} new change${result.changesFound === 1 ? "" : "s"} detected`
                        : "No new publications",
                      {
                        description: `${result.sourcesChecked} sources checked · ${result.issuesCreated} contract issue${result.issuesCreated === 1 ? "" : "s"} opened.`,
                      },
                    ),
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
                  description="One connector per source; adding a jurisdiction adds a rule pack and its sources."
                >
                  {data.sources.length === 0 ? (
                    <EmptyState title="No sources registered" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.sources.map((source) => (
                        <li key={source.id} className="px-5 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <CountryTag code={source.countryCode} name={source.countryName} />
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
                                {SOURCE_TYPE_LABELS[source.sourceType] ??
                                  humanize(source.sourceType)}
                              </p>
                              <p className="mt-1 text-xs text-muted-foreground">
                                Checked {relativeTime(source.lastCheckedAt)}
                              </p>
                              <p className="mt-1 text-xs">
                                {source.lastStatus === "error" ? (
                                  <span className="font-semibold text-terracotta">
                                    Last check failed
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">
                                    {source.changesTracked} change
                                    {source.changesTracked === 1 ? "" : "s"} tracked
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>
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
                              {formatDateTime(entry.startedAt)}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Triggered by {entry.triggeredBy ?? "scheduler"}
                            </p>
                          </div>
                          <div className="text-right text-xs text-muted-foreground">
                            <p>
                              <span className="font-mono font-semibold text-ink">
                                {entry.changesFound}
                              </span>{" "}
                              change
                              {entry.changesFound === 1 ? "" : "s"} found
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

                <Panel title="How coverage grows">
                  <PanelBody>
                    <InlineNote>
                      A jurisdiction is added as a rule pack: its trusted sources, the obligations
                      each regulation creates, the test for which contracts it applies to, and the
                      wording that satisfies it. Nothing in the monitor, the review workflow or the
                      interface changes when a country is added.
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
