import { createFileRoute, Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";

import { PageHeader } from "@/components/app-shell";
import { AsyncSection, DefinitionRow, EmptyState, Panel, PanelBody } from "@/components/panels";
import {
  ChangeBadge,
  ChangeKindTag,
  CountryTag,
  FindingBadge,
  IssueBadge,
  InlineNote,
  SeverityBadge,
  VerificationBadge,
} from "@/components/status";
import { formatDate } from "@/lib/format";
import { DateTime, Deadline, Effect } from "@/components/time";
import { JURISDICTION_LEVEL_LABELS } from "@/shared/jurisdictions";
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
              <ChangeKindTag kind={change.changeKind} />
              <VerificationBadge status={change.verificationStatus} />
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
                      Source: {data.change.provision ?? data.change.sourceReference}
                      {data.change.sourceUrl && (
                        <a
                          href={data.change.sourceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="ml-2 inline-flex items-center gap-1 font-medium text-terracotta hover:underline"
                        >
                          Official text <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <span className="mt-0.5 block">
                        Collected from {data.change.sourceName} · recorded{" "}
                        <DateTime value={data.change.detectedAt} />
                        {data.change.verifiedAt
                          ? ` · checked against the official text on ${formatDate(data.change.verifiedAt)}`
                          : ""}
                      </span>
                    </p>
                    {data.change.verificationStatus === "illustrative" && (
                      <div className="mt-3">
                        <InlineNote>
                          Illustrative sample from the demonstration feed. It shows how the workflow
                          handles a published change; it is not a verified legal update.
                        </InlineNote>
                      </div>
                    )}
                  </PanelBody>
                </Panel>

                <Panel
                  title="Contracts this reaches"
                  description={
                    data.change.verificationStatus === "retrieved"
                      ? "Retrieved from an official source but not analysed against contracts, so it opens no issues on its own."
                      : data.change.contractImpact === "process_only"
                        ? "This regulation changes reporting and process obligations, not contract wording."
                        : "Each contract in scope was tested against the rule; only gaps and open questions are listed."
                  }
                >
                  {data.issues.length === 0 ? (
                    <EmptyState
                      title={
                        data.change.verificationStatus === "retrieved"
                          ? "Not assessed against contracts"
                          : data.change.contractImpact === "process_only"
                            ? "No contract wording changes needed"
                            : "No issues found"
                      }
                      description={
                        data.change.verificationStatus === "retrieved"
                          ? "A reviewer should read the official text and decide whether a rule needs updating. Kindred does not act on unverified records."
                          : data.change.contractImpact === "process_only"
                            ? "Kindred tracks the effective date so the reporting obligation is not missed, but no clause has to change."
                            : "No contract in scope was found to conflict with this rule. Contracts outside its jurisdiction are not tested."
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
                                {issue.subdivisionName ? ` · ${issue.subdivisionName}` : ""}
                              </span>
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5">
                              <FindingBadge type={issue.findingType} />
                              <IssueBadge status={issue.status} />
                            </span>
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
                            <DateTime value={entry.timestamp} />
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
                      {data.change.changeKind === "baseline" ? (
                        <>
                          <DefinitionRow label="Status" value={<Effect change={data.change} />} />
                          <DefinitionRow
                            label="Last verified"
                            value={formatDate(data.change.verifiedAt)}
                          />
                        </>
                      ) : (
                        <>
                          <DefinitionRow
                            label="Published"
                            value={formatDate(data.change.publicationDate)}
                          />
                          <DefinitionRow
                            label="Detected"
                            value={formatDate(data.change.detectedAt)}
                          />
                          <DefinitionRow
                            label="Takes effect"
                            value={
                              data.change.effectiveDate ? (
                                <span>
                                  {formatDate(data.change.effectiveDate)}
                                  <span className="block text-xs font-normal text-muted-foreground">
                                    <Deadline value={data.change.effectiveDate} />
                                  </span>
                                </span>
                              ) : (
                                "Not stated by the source"
                              )
                            }
                          />
                        </>
                      )}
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
                        label="Level"
                        value={
                          data.change.jurisdictionLevel
                            ? JURISDICTION_LEVEL_LABELS[data.change.jurisdictionLevel]
                            : "National"
                        }
                      />
                      <DefinitionRow label="Applies in" value={data.change.scopeLabel} />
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
                        country alone. A state or nation-level provision is only tested against
                        employees recorded in that state or nation.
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
