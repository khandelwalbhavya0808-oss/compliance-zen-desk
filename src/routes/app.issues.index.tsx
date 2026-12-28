import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight } from "lucide-react";

import { PageHeader, SampleTag } from "@/components/app-shell";
import { AsyncSection, EmptyState, Panel } from "@/components/panels";
import {
  ConfidenceMeter,
  CountryTag,
  FindingBadge,
  IssueBadge,
  SeverityBadge,
} from "@/components/status";
import { formatDate } from "@/lib/format";
import { Deadline } from "@/components/time";
import { useIssues, issuesQueryOptions } from "@/lib/api";
import { ISSUE_STATUS_LABELS, type IssueStatus } from "@/shared/types";

export const Route = createFileRoute("/app/issues/")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(issuesQueryOptions({ openOnly: true })),
  head: () => ({
    meta: [
      { title: "Review queue — Kindred" },
      {
        name: "description",
        content:
          "Compliance issues awaiting analysis, review or approval, ordered by effective date.",
      },
    ],
  }),
  component: ReviewQueue,
});

const FILTERS: Array<{ key: "open" | "all" | IssueStatus; label: string }> = [
  { key: "open", label: "Open" },
  { key: "detected", label: ISSUE_STATUS_LABELS.detected },
  { key: "draft_generated", label: ISSUE_STATUS_LABELS.draft_generated },
  { key: "in_review", label: ISSUE_STATUS_LABELS.in_review },
  { key: "approved", label: ISSUE_STATUS_LABELS.approved },
  { key: "all", label: "All" },
];

function ReviewQueue() {
  const [filter, setFilter] = useState<"open" | "all" | IssueStatus>("open");

  const issues = useIssues(
    filter === "open" ? { openOnly: true } : filter === "all" ? {} : { status: filter },
  );

  return (
    <>
      <PageHeader
        eyebrow="Human review"
        title="Review queue"
        description="Every contract a regulation actually reaches, with the deadline that applies to it. Nothing here changes a contract until someone approves it."
      />

      <div className="px-5 py-8 sm:px-8">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((option) => (
            <button
              key={option.key}
              onClick={() => setFilter(option.key)}
              className={
                "rounded-md border px-3 py-1.5 text-sm transition-colors " +
                (filter === option.key
                  ? "border-espresso bg-espresso text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:bg-accent")
              }
            >
              {option.label}
            </button>
          ))}
        </div>

        <Panel className="mt-6">
          <div className="hidden grid-cols-[1.4fr_1.3fr_0.9fr_0.9fr_0.9fr] gap-4 border-b border-border bg-secondary/60 px-5 py-2.5 lg:grid">
            {["Employee", "Clause and change", "Deadline", "Draft", "Status"].map((heading) => (
              <span key={heading} className="label-caps">
                {heading}
              </span>
            ))}
          </div>

          <AsyncSection
            query={issues}
            isEmpty={(data) => data.length === 0}
            empty={
              <EmptyState
                title={
                  filter === "open"
                    ? "Nothing is waiting for a decision"
                    : "No issues in this state"
                }
                description="Issues appear here when a monitored regulation is matched to a specific clause in a live contract."
              />
            }
          >
            {(rows) => (
              <ul className="divide-y divide-border">
                {rows.map((issue) => (
                  <li key={issue.id}>
                    <Link
                      to="/app/issues/$issueId"
                      params={{ issueId: issue.id }}
                      className="group grid gap-3 px-5 py-4 transition-colors hover:bg-secondary/50 lg:grid-cols-[1.4fr_1.3fr_0.9fr_0.9fr_0.9fr] lg:items-center lg:gap-4"
                    >
                      <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-medium text-ink">
                            {issue.employeeName}
                          </span>
                          <SampleTag sample={issue.isSample} />
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {issue.jobTitle} · {issue.entityName}
                        </span>
                        <span className="mt-1.5 block">
                          <CountryTag
                            code={issue.countryCode}
                            name={issue.countryName}
                            subdivision={issue.subdivisionName}
                          />
                        </span>
                      </span>

                      <span className="min-w-0">
                        <span className="block text-sm text-foreground">{issue.clauseHeading}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                          {issue.changeTopic}
                        </span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          <SeverityBadge severity={issue.severity} />
                          <FindingBadge type={issue.findingType} />
                        </span>
                      </span>

                      <span className="text-sm text-foreground">
                        <span className="label-caps mr-2 lg:hidden">Effective</span>
                        {issue.changeKind === "baseline"
                          ? "In force"
                          : formatDate(issue.effectiveDate)}
                        <span className="block text-xs text-muted-foreground">
                          {issue.changeKind === "baseline" ? (
                            issue.legalCitation
                          ) : issue.effectiveDate ? (
                            <Deadline value={issue.effectiveDate} />
                          ) : (
                            "Date not stated"
                          )}
                        </span>
                      </span>

                      <span className="text-sm text-muted-foreground">
                        {issue.hasDraft && issue.draftConfidence !== null ? (
                          <ConfidenceMeter value={issue.draftConfidence} />
                        ) : issue.findingType === "needs_information" ? (
                          "Waiting for information"
                        ) : (
                          "Not drafted"
                        )}
                      </span>

                      <span className="flex items-center justify-between gap-3">
                        <IssueBadge status={issue.status} />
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
