import { createFileRoute, Link } from "@tanstack/react-router";

import { PageHeader } from "@/components/app-shell";
import { AsyncSection, DefinitionRow, EmptyState, Panel, PanelBody } from "@/components/panels";
import {
  ChangeBadge,
  CountryTag,
  IssueBadge,
  InlineNote,
  SeverityBadge,
} from "@/components/status";
import { describeDeadline, formatDate, formatDateTime } from "@/lib/format";
import { useChange, changeQueryOptions } from "@/lib/api";

export const Route = createFileRoute("/app/changes/$changeId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(changeQueryOptions(params.changeId)),
  head: () => ({ meta: [{ title: "Legal change — Kindred" }] }),
  component: ChangeDetail,
});

function ChangeDetail() {
  const { changeId } = Route.useParams();
  const query = useChange(changeId);

  const change = query.data?.change;

  return (
    <>
      <PageHeader
        eyebrow={change ? `${change.countryName} · ${change.topic}` : "Legal change"}
        title={change?.title ?? "Legal change"}
        description={change?.description}
        back={{ to: "/app/changes", label: "All changes" }}
        actions={
          change && (
            <>
              <SeverityBadge severity={change.severity} />
              <ChangeBadge status={change.status} />
            </>
          )
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <AsyncSection query={query} empty={null} loadingLabel="Loading the change">
          {(data) => (
            <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
              <div className="space-y-6">
                <Panel title="What the regulation requires">
                  <PanelBody>
                    {data.change.requirements.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No obligations were published with this entry.
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {data.change.requirements.map((requirement) => (
                          <li
                            key={requirement}
                            className="flex gap-3 text-sm leading-relaxed text-foreground"
                          >
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-terracotta" />
                            {requirement}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-5 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
                      Source: {data.change.sourceReference}
                      <span className="mt-0.5 block">
                        Collected from {data.change.sourceName} · detected{" "}
                        {formatDateTime(data.change.detectedAt)}
                      </span>
                    </p>
                  </PanelBody>
                </Panel>

                <Panel
                  title="Contracts this reaches"
                  description={
                    data.change.contractImpact === "process_only"
                      ? "This regulation changes reporting and process obligations, not contract wording."
                      : "Each contract was tested against the rule; only genuine gaps are listed."
                  }
                >
                  {data.issues.length === 0 ? (
                    <EmptyState
                      title={
                        data.change.contractImpact === "process_only"
                          ? "No contract wording changes needed"
                          : "No contracts are affected"
                      }
                      description={
                        data.change.contractImpact === "process_only"
                          ? "Kindred tracks the effective date so the reporting obligation is not missed, but no clause has to change."
                          : "Every contract in scope already satisfies the obligations in this change."
                      }
                    />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.issues.map((issue) => (
                        <li key={issue.id}>
                          <Link
                            to="/app/issues/$issueId"
                            params={{ issueId: issue.id }}
                            className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 transition-colors hover:bg-secondary/50"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-ink">
                                {issue.employeeName}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {issue.jobTitle} · {issue.entityName} ·{" "}
                                {issue.contractVersionLabel ?? "—"}
                              </span>
                              <span className="mt-1.5 block text-sm text-foreground">
                                {issue.clauseHeading}
                              </span>
                            </span>
                            <IssueBadge status={issue.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="Activity">
                  {data.history.length === 0 ? (
                    <EmptyState title="No activity recorded yet" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.history.map((entry) => (
                        <li
                          key={entry.id}
                          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-sm"
                        >
                          <span className="font-mono text-xs text-muted-foreground">
                            {formatDateTime(entry.timestamp)}
                          </span>
                          <span className="text-foreground">{entry.action}</span>
                          <span className="text-xs text-muted-foreground">
                            by {entry.actorLabel} ({entry.actorRole})
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <aside className="space-y-6">
                <Panel title="Dates">
                  <PanelBody>
                    <dl className="space-y-3">
                      <DefinitionRow
                        label="Published"
                        value={formatDate(data.change.publicationDate)}
                      />
                      <DefinitionRow label="Detected" value={formatDate(data.change.detectedAt)} />
                      <DefinitionRow
                        label="Takes effect"
                        value={
                          <span>
                            {formatDate(data.change.effectiveDate)}
                            <span className="block text-xs font-normal text-muted-foreground">
                              {describeDeadline(data.change.effectiveDate)}
                            </span>
                          </span>
                        }
                      />
                    </dl>
                  </PanelBody>
                </Panel>

                <Panel title="Scope">
                  <PanelBody>
                    <div className="mb-4">
                      <CountryTag code={data.change.countryCode} name={data.change.countryName} />
                    </div>
                    <dl className="space-y-3">
                      <DefinitionRow
                        label="Contracts affected"
                        value={String(data.change.affectedContracts)}
                      />
                      <DefinitionRow
                        label="Employees affected"
                        value={String(data.change.affectedEmployees)}
                      />
                      <DefinitionRow label="Open" value={String(data.change.openIssues)} />
                      <DefinitionRow label="Resolved" value={String(data.change.resolvedIssues)} />
                    </dl>
                    <div className="mt-4 border-t border-border pt-4">
                      <InlineNote>
                        Applicability is decided per contract by the jurisdiction rule, not by
                        country alone — a regulation about fixed-term probation does not touch a
                        permanent contract.
                      </InlineNote>
                    </div>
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
