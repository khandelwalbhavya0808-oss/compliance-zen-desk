import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Check, ExternalLink, MessageSquare, Pencil, Sparkles, X, XCircle } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, SampleTag } from "@/components/app-shell";
import { ActionButton, TextareaInput } from "@/components/actions";
import { AsyncSection, DefinitionRow, FormNotice, Panel, PanelBody } from "@/components/panels";
import {
  AiDraftNotice,
  ConfidenceMeter,
  CountryTag,
  FindingBadge,
  InlineNote,
  IssueBadge,
  SeverityBadge,
  VerificationBadge,
} from "@/components/status";
import { diffStats, diffWords, type DiffSegment } from "@/lib/diff";
import { describeEffect, formatDate, formatDateTime } from "@/lib/format";
import { DateTime, Deadline, Effect } from "@/components/time";
import { useNow } from "@/hooks/use-now";
import {
  useAnalyzeIssue,
  useDismissIssue,
  useIssue,
  issueQueryOptions,
  useOpenReview,
  useSubmitReview,
} from "@/lib/api";
import {
  ISSUE_STATUS_LABELS,
  REVIEW_DECISION_LABELS,
  ROLE_LABELS,
  type IssueStatus,
  type Role,
} from "@/shared/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/issues/$issueId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(issueQueryOptions(params.issueId)),
  head: () => ({
    meta: [{ title: "Contract review — Kindred" }, { name: "robots", content: "noindex" }],
  }),
  component: IssueWorkspace,
});

const STEPS: Array<{ key: IssueStatus | "decision"; label: string }> = [
  { key: "detected", label: "Detected" },
  { key: "analyzing", label: "Analysed" },
  { key: "draft_generated", label: "Draft generated" },
  { key: "in_review", label: "Human review" },
  { key: "decision", label: "Approved" },
];

const STEP_ORDER: Record<IssueStatus, number> = {
  detected: 0,
  analyzing: 1,
  draft_generated: 2,
  in_review: 3,
  approved: 4,
  rejected: 4,
  dismissed: 4,
};

/** What the decisions panel says before anyone has decided, by issue state. */
const AWAITING_DECISION: Record<IssueStatus, string> = {
  detected: "No decision yet — a revision has not been drafted for this clause.",
  analyzing: "No decision yet — a revision is being drafted.",
  draft_generated: "No decision yet — a draft is waiting for a reviewer.",
  in_review: "In review — no decision recorded yet.",
  approved: "No decision has been recorded yet.",
  rejected: "No decision has been recorded yet.",
  dismissed: "No decision has been recorded yet.",
};

type IssuePayload = NonNullable<ReturnType<typeof useIssue>["data"]>;

interface DecisionEntry {
  id: string;
  label: string;
  by: string;
  role: string;
  at: string;
  reason: string | null;
  versionLabel: string | null;
}

/**
 * Every decision on the issue, newest first. Reviews carry approve / reject /
 * send-back; a dismissal is a decision too, but it is recorded in the audit log
 * rather than as a review, so it is folded in here — otherwise a dismissed issue
 * would claim nobody had decided anything.
 */
function decisions(data: IssuePayload): DecisionEntry[] {
  const reviews: DecisionEntry[] = data.issue.reviews.map((review) => ({
    id: review.id,
    label:
      REVIEW_DECISION_LABELS[review.decision as keyof typeof REVIEW_DECISION_LABELS] ??
      review.decision,
    by: review.reviewerName,
    role: ROLE_LABELS[review.reviewerRole as Role] ?? review.reviewerRole,
    at: review.createdAt,
    reason: review.comment,
    versionLabel: review.resultingVersionLabel,
  }));

  const dismissals: DecisionEntry[] = data.history
    .filter((entry) => entry.action === "Dismissed compliance issue")
    .map((entry) => ({
      id: entry.id,
      label: "Dismissed",
      by: entry.actorLabel,
      role: entry.actorRole,
      at: entry.timestamp,
      reason: entry.reason,
      versionLabel: null,
    }));

  return [...reviews, ...dismissals].sort((a, b) => b.at.localeCompare(a.at));
}

function IssueWorkspace() {
  const now = useNow();
  const { issueId } = Route.useParams();
  const query = useIssue(issueId);

  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [dismissReason, setDismissReason] = useState("");
  const [showDismiss, setShowDismiss] = useState(false);

  const analyze = useAnalyzeIssue();
  const openReview = useOpenReview();
  const review = useSubmitReview();
  const dismiss = useDismissIssue();

  const detail = query.data?.issue;
  const draft = detail?.currentDraft ?? null;
  const proposed = draftText ?? draft?.suggestedText ?? "";

  const segments = useMemo(
    () => (draft ? diffWords(draft.originalText, proposed) : []),
    [draft, proposed],
  );
  const stats = useMemo(() => diffStats(segments), [segments]);

  const closed =
    detail?.status === "approved" ||
    detail?.status === "rejected" ||
    detail?.status === "dismissed";

  function runAnalysis() {
    analyze.mutate(issueId, {
      onSuccess: (result) => {
        setDraftText(null);
        setEditing(false);
        toast.success("Draft prepared for review", {
          description: result.fellBackToRulePack
            ? `The language model was unavailable, so the jurisdiction rule pack drafted this instead. It still needs human approval.`
            : `${result.provider} · confidence ${Math.round(result.confidence * 100)}%. It still needs human approval.`,
        });
      },
      onError: (error) => toast.error(error.message),
    });
  }

  function decide(decision: "approved" | "rejected" | "changes_requested") {
    review.mutate(
      {
        issueId,
        decision,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        ...(decision === "approved" && draftText !== null ? { editedText: draftText } : {}),
      },
      {
        onSuccess: (result) => {
          setComment("");
          setEditing(false);
          setDraftText(null);
          if (result.decision === "approved") {
            toast.success(`Approved — contract updated to ${result.newVersionLabel}`, {
              description: "The previous version stays retrievable from the contract's history.",
            });
          } else {
            toast.success(REVIEW_DECISION_LABELS[result.decision]);
          }
        },
        onError: (error) => toast.error(error.message),
      },
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={detail ? `${detail.countryName} · ${detail.changeTopic}` : "Compliance issue"}
        title={detail ? `${detail.employeeName} — ${detail.clauseHeading}` : "Compliance issue"}
        description={detail ? `${detail.changeTitle}. ${describeEffect(detail, now)}.` : undefined}
        back={{ to: "/app/issues", label: "Review queue" }}
        actions={
          detail && (
            <>
              <SampleTag sample={detail.isSample} />
              <SeverityBadge severity={detail.severity} />
              <FindingBadge type={detail.findingType} />
              <IssueBadge status={detail.status} />
            </>
          )
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <AsyncSection query={query} empty={null} loadingLabel="Loading the review">
          {(data) => (
            <div className="space-y-6">
              <Workflow status={data.issue.status} />

              <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
                <div className="space-y-6">
                  <Panel title="Why this contract was flagged">
                    <PanelBody className="space-y-4">
                      <p className="text-sm leading-relaxed text-foreground">
                        {data.issue.explanation}
                      </p>

                      {data.issue.findingType === "needs_information" && (
                        <div className="rounded-md border border-ochre/40 bg-ochre/10 p-3.5">
                          <p className="label-caps">
                            Information needed before anything is drafted
                          </p>
                          <ul className="mt-2 space-y-1.5">
                            {data.issue.missingInformation.map((item) => (
                              <li
                                key={item}
                                className="flex gap-3 text-sm leading-relaxed text-foreground"
                              >
                                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-ochre" />
                                {item}
                              </li>
                            ))}
                          </ul>
                          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                            This is not a finding that the contract is non-compliant. Whether the
                            rule applies, or what it requires, depends on these facts.
                          </p>
                        </div>
                      )}

                      <div>
                        <p className="label-caps">Wording at issue — {data.issue.clauseHeading}</p>
                        <p className="mt-2 rounded-md border border-ochre/40 bg-ochre/10 p-3.5 font-mono text-[13px] leading-[1.8] text-foreground">
                          {data.issue.affectedClause}
                        </p>
                      </div>

                      <div>
                        <p className="label-caps">Obligations under the change</p>
                        <ul className="mt-2 space-y-2">
                          {data.issue.changeRequirements.map((requirement) => (
                            <li
                              key={requirement}
                              className="flex gap-3 text-sm leading-relaxed text-foreground"
                            >
                              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-terracotta" />
                              {requirement}
                            </li>
                          ))}
                        </ul>
                      </div>

                      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
                        Source: {data.issue.legalCitation ?? data.issue.changeSourceReference}
                        {data.issue.sourceUrl && (
                          <>
                            {" "}
                            ·{" "}
                            <a
                              href={data.issue.sourceUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 font-medium text-terracotta hover:underline"
                            >
                              official text <ExternalLink className="h-3 w-3" />
                            </a>
                          </>
                        )}{" "}
                        ·{" "}
                        <Link
                          to="/app/changes/$changeId"
                          params={{ changeId: data.issue.changeId }}
                          className="font-medium text-terracotta hover:underline"
                        >
                          open the full change
                        </Link>
                      </p>
                    </PanelBody>
                  </Panel>

                  {draft ? (
                    <>
                      <Panel
                        title="Proposed revision"
                        description={`Prepared ${formatDateTime(draft.createdAt, { local: now !== null })}`}
                        action={<ConfidenceMeter value={draft.confidence} />}
                      >
                        <PanelBody className="space-y-5">
                          <AiDraftNotice provider={draft.provider} model={draft.model} />

                          <div>
                            <p className="label-caps">What changed and why</p>
                            <p className="mt-2 text-sm leading-relaxed text-foreground">
                              {draft.summary}
                            </p>
                          </div>

                          <div>
                            <p className="label-caps">Compliance implication</p>
                            <p className="mt-2 text-sm leading-relaxed text-foreground">
                              {draft.explanation}
                            </p>
                            {draft.legalCitation && (
                              <p className="mt-2 text-xs text-muted-foreground">
                                Relies only on: {draft.legalCitation}
                              </p>
                            )}
                          </div>

                          <div>
                            <p className="label-caps">Recommended change</p>
                            <p className="mt-2 text-sm leading-relaxed text-foreground">
                              {draft.recommendedChange}
                            </p>
                          </div>

                          {draft.assumptions.length > 0 && (
                            <div>
                              <p className="label-caps">Assumptions made</p>
                              <ul className="mt-2 space-y-2">
                                {draft.assumptions.map((assumption) => (
                                  <li
                                    key={assumption}
                                    className="flex gap-3 text-sm leading-relaxed text-muted-foreground"
                                  >
                                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-ochre" />
                                    {assumption}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </PanelBody>
                      </Panel>

                      <Panel
                        title="Tracked changes"
                        description={`${data.issue.contractVersionLabel ?? "Live version"} against the draft · ${stats.removedWords} words removed · ${stats.addedWords} words added`}
                        action={
                          !closed &&
                          data.canApprove && (
                            <button
                              onClick={() => {
                                setEditing((value) => !value);
                                if (draftText === null) setDraftText(draft.suggestedText);
                              }}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-terracotta hover:underline"
                            >
                              <Pencil className="h-3 w-3" />
                              {editing ? "Done editing" : "Edit wording"}
                            </button>
                          )
                        }
                      >
                        {editing && (
                          <div className="border-b border-border px-5 py-5">
                            <textarea
                              value={proposed}
                              onChange={(event) => setDraftText(event.target.value)}
                              rows={10}
                              className="w-full rounded-md border border-border bg-background p-3 font-mono text-[13px] leading-[1.8] outline-none focus:border-terracotta"
                            />
                            <p className="mt-2 text-xs text-muted-foreground">
                              The tracked changes below update as you type. Your edit replaces the
                              drafted wording when you approve, and is recorded against your name in
                              the audit trail.
                            </p>
                          </div>
                        )}

                        <Redline segments={segments} />
                      </Panel>

                      {!closed && (
                        <Panel title="Decision">
                          <PanelBody className="space-y-4">
                            {data.canApprove ? (
                              <InlineNote>
                                Approving publishes a new contract version. The current version is
                                kept and stays retrievable — nothing is overwritten.
                              </InlineNote>
                            ) : (
                              <InlineNote>
                                Your role can comment on this draft and send it back for edits.
                                Publishing a new contract version requires a Legal or Admin
                                approval.
                              </InlineNote>
                            )}

                            <TextareaInput
                              label="Comment for the record"
                              rows={3}
                              value={comment}
                              onChange={(event) => setComment(event.target.value)}
                              placeholder="Optional. Recorded in the audit trail with your decision."
                            />

                            <FormNotice error={review.error} />

                            <div className="flex flex-wrap gap-2">
                              {data.canApprove && (
                                <ActionButton
                                  variant="approve"
                                  loading={
                                    review.isPending && review.variables?.decision === "approved"
                                  }
                                  onClick={() => decide("approved")}
                                  icon={<Check className="h-4 w-4" />}
                                >
                                  Approve and publish version
                                </ActionButton>
                              )}
                              <ActionButton
                                variant="secondary"
                                loading={
                                  review.isPending &&
                                  review.variables?.decision === "changes_requested"
                                }
                                onClick={() => decide("changes_requested")}
                                icon={<MessageSquare className="h-4 w-4" />}
                              >
                                Send back for edits
                              </ActionButton>
                              {data.canApprove && (
                                <ActionButton
                                  variant="secondary"
                                  loading={
                                    review.isPending && review.variables?.decision === "rejected"
                                  }
                                  onClick={() => decide("rejected")}
                                  icon={<X className="h-4 w-4" />}
                                >
                                  Reject draft
                                </ActionButton>
                              )}
                              {data.canAnalyze && (
                                <ActionButton
                                  variant="quiet"
                                  loading={analyze.isPending}
                                  onClick={runAnalysis}
                                  icon={<Sparkles className="h-4 w-4" />}
                                >
                                  Draft again
                                </ActionButton>
                              )}
                            </div>
                          </PanelBody>
                        </Panel>
                      )}
                    </>
                  ) : (
                    <Panel title="No draft yet">
                      <PanelBody className="space-y-4">
                        <p className="text-sm leading-relaxed text-foreground">
                          The gap has been identified but no revised wording has been prepared.
                          Running the analysis produces a drafted clause for review; it does not
                          change the contract.
                        </p>
                        <FormNotice error={analyze.error} />
                        {data.issue.findingType === "needs_information" ? (
                          <InlineNote>
                            No revision can be prepared until the information above is supplied. If
                            the rule turns out not to apply, dismiss the issue with the reason.
                          </InlineNote>
                        ) : data.canAnalyze ? (
                          <ActionButton
                            variant="primary"
                            loading={analyze.isPending}
                            onClick={runAnalysis}
                            icon={<Sparkles className="h-4 w-4" />}
                          >
                            Prepare a revision
                          </ActionButton>
                        ) : (
                          <InlineNote>
                            Your role cannot start an analysis. Ask an HR or Legal colleague to
                            prepare the revision.
                          </InlineNote>
                        )}
                      </PanelBody>
                    </Panel>
                  )}

                  {!closed && data.issue.status !== "in_review" && draft && (
                    <Panel title="Assign to review">
                      <PanelBody className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-muted-foreground">
                          Moving this to review shows the rest of the team that it is being worked
                          on.
                        </p>
                        <ActionButton
                          variant="secondary"
                          loading={openReview.isPending}
                          onClick={() =>
                            openReview.mutate(issueId, {
                              onSuccess: () => toast.success("Moved to review"),
                              onError: (error) => toast.error(error.message),
                            })
                          }
                        >
                          Open review
                        </ActionButton>
                      </PanelBody>
                    </Panel>
                  )}

                  <Panel
                    title="Decisions on this issue"
                    description="Who decided, when, and why — the record behind any version change."
                  >
                    {decisions(data).length === 0 ? (
                      <PanelBody>
                        <p className="text-sm text-muted-foreground">
                          {AWAITING_DECISION[data.issue.status]}
                        </p>
                      </PanelBody>
                    ) : (
                      <ul className="divide-y divide-border">
                        {decisions(data).map((entry) => (
                          <li key={entry.id} className="px-5 py-4">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                              <span className="text-sm font-semibold text-ink">
                                {entry.label}
                                {entry.versionLabel && (
                                  <span className="ml-2 font-mono text-xs font-semibold text-sage">
                                    → {entry.versionLabel}
                                  </span>
                                )}
                              </span>
                              <time
                                dateTime={entry.at}
                                className="font-mono text-xs text-muted-foreground"
                              >
                                <DateTime value={entry.at} />
                              </time>
                            </div>
                            <p className="mt-0.5 text-sm text-foreground">
                              {entry.by}
                              <span className="ml-2 text-xs text-muted-foreground">
                                {entry.role}
                              </span>
                            </p>
                            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                              <span className="label-caps mr-2">Reason</span>
                              {entry.reason ?? (
                                <span className="italic">No reason was recorded.</span>
                              )}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                </div>

                <aside className="space-y-6">
                  <Panel title="Contract">
                    <PanelBody>
                      <dl className="space-y-3">
                        <DefinitionRow label="Employee" value={data.issue.employeeName} />
                        <DefinitionRow label="Role" value={data.issue.jobTitle} />
                        <DefinitionRow label="Entity" value={data.issue.entityName} />
                        <DefinitionRow
                          label="Version assessed"
                          value={data.issue.contractVersionLabel ?? "—"}
                        />
                      </dl>
                      <div className="mt-4 border-t border-border pt-4">
                        <CountryTag
                          code={data.issue.countryCode}
                          name={data.issue.countryName}
                          subdivision={data.issue.subdivisionName}
                        />
                      </div>
                      <Link
                        to="/app/contracts/$contractId"
                        params={{ contractId: data.issue.contractId }}
                        className="mt-4 inline-block text-sm font-medium text-terracotta hover:underline"
                      >
                        Open contract and history
                      </Link>
                    </PanelBody>
                  </Panel>

                  <Panel title="Regulation">
                    <PanelBody>
                      <div className="mb-4">
                        <VerificationBadge status={data.issue.verificationStatus} />
                      </div>
                      <dl className="space-y-3">
                        {data.issue.changeKind === "baseline" ? (
                          <DefinitionRow label="Status" value={<Effect change={data.issue} />} />
                        ) : (
                          <>
                            <DefinitionRow
                              label="Published"
                              value={formatDate(data.issue.publicationDate)}
                            />
                            <DefinitionRow
                              label="Takes effect"
                              value={formatDate(data.issue.effectiveDate)}
                            />
                            <DefinitionRow
                              label="Deadline"
                              value={<Deadline value={data.issue.effectiveDate} />}
                            />
                          </>
                        )}
                        <DefinitionRow
                          label="Work location"
                          value={data.issue.subdivisionName ?? data.issue.countryName}
                        />
                      </dl>
                      <p className="mt-4 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
                        {data.issue.legalCitation ?? data.issue.changeSourceReference}
                      </p>
                    </PanelBody>
                  </Panel>

                  <Panel title="Analysis engine">
                    <PanelBody>
                      <dl className="space-y-3">
                        <DefinitionRow label="Provider" value={data.engine.primary} />
                        <DefinitionRow label="Prompt" value={data.engine.promptVersion} />
                      </dl>
                      <p className="mt-4 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
                        {data.engine.modelConfigured
                          ? "Drafts are produced by a language model against a structured prompt, then validated before they are stored. The jurisdiction rule pack is the fallback if a response fails validation."
                          : "No language model is configured for this deployment, so drafts come from the jurisdiction rule pack's own remediation. Set ANTHROPIC_API_KEY to enable model drafting."}
                      </p>
                    </PanelBody>
                  </Panel>

                  {data.canDismiss && !closed && (
                    <Panel title="Not applicable?">
                      <PanelBody className="space-y-3">
                        {showDismiss ? (
                          <>
                            <TextareaInput
                              label="Reason"
                              rows={3}
                              value={dismissReason}
                              onChange={(event) => setDismissReason(event.target.value)}
                              placeholder="Explain why this regulation does not apply to this contract."
                            />
                            <FormNotice error={dismiss.error} />
                            <div className="flex gap-2">
                              <ActionButton
                                variant="danger"
                                loading={dismiss.isPending}
                                onClick={() =>
                                  dismiss.mutate(
                                    { issueId, reason: dismissReason },
                                    {
                                      onSuccess: () => {
                                        setShowDismiss(false);
                                        toast.success("Issue dismissed");
                                      },
                                      onError: (error) => toast.error(error.message),
                                    },
                                  )
                                }
                              >
                                Dismiss issue
                              </ActionButton>
                              <ActionButton variant="quiet" onClick={() => setShowDismiss(false)}>
                                Cancel
                              </ActionButton>
                            </div>
                          </>
                        ) : (
                          <ActionButton
                            variant="secondary"
                            onClick={() => setShowDismiss(true)}
                            icon={<XCircle className="h-4 w-4" />}
                          >
                            Dismiss with a reason
                          </ActionButton>
                        )}
                      </PanelBody>
                    </Panel>
                  )}
                </aside>
              </div>
            </div>
          )}
        </AsyncSection>
      </div>
    </>
  );
}

function Workflow({ status }: { status: IssueStatus }) {
  const current = STEP_ORDER[status];
  const finalLabel =
    status === "rejected"
      ? "Rejected"
      : status === "dismissed"
        ? "Dismissed"
        : ISSUE_STATUS_LABELS.approved;

  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-3 rounded-lg border border-border bg-card px-5 py-4">
      {STEPS.map((step, index) => {
        const label = step.key === "decision" ? finalLabel : step.label;
        const done = index < current;
        const active = index === current;
        const failed = index === 4 && (status === "rejected" || status === "dismissed");

        return (
          <li key={step.key} className="flex items-center gap-2">
            <span
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-semibold",
                failed && active
                  ? "border-muted-foreground bg-muted text-muted-foreground"
                  : done
                    ? "border-sage bg-sage text-sage-foreground"
                    : active
                      ? "border-terracotta bg-terracotta text-terracotta-foreground"
                      : "border-border bg-card text-muted-foreground",
              )}
            >
              {done ? "✓" : index + 1}
            </span>
            <span
              className={cn(
                "text-sm",
                active
                  ? "font-medium text-ink"
                  : done
                    ? "text-foreground"
                    : "text-muted-foreground",
              )}
            >
              {label}
            </span>
            {index < STEPS.length - 1 && (
              <span className="mx-1 hidden h-px w-6 bg-border sm:block" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

const REMOVED_CLASS = "bg-terracotta/12 text-terracotta line-through decoration-terracotta/60";
const ADDED_CLASS =
  "bg-sage/12 text-sage underline decoration-sage/70 decoration-2 underline-offset-2";

/**
 * A single tracked-changes view, the way Word renders a redline: one passage
 * in reading order, deletions struck through and insertions underlined. Legal
 * reviewers read contract changes in exactly this form, so the comparison is
 * shown that way rather than as two texts they would have to reconcile.
 */
function Redline({ segments }: { segments: DiffSegment[] }) {
  return (
    <div className="px-5 py-5">
      <p className="font-mono text-[13px] leading-[1.9] text-foreground">
        {segments.map((segment, index) => {
          if (segment.kind === "same") return <span key={index}>{segment.text}</span>;

          // Mark only the words: underlining or striking the trailing space
          // would run the decoration into the next, unchanged word.
          const trailing = segment.text.match(/\s*$/)?.[0] ?? "";
          const words = segment.text.slice(0, segment.text.length - trailing.length);
          return segment.kind === "removed" ? (
            <span key={index}>
              <del className={REMOVED_CLASS}>{words}</del>
              {trailing}
            </span>
          ) : (
            <span key={index}>
              <ins className={ADDED_CLASS}>{words}</ins>
              {trailing}
            </span>
          );
        })}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <del className={cn("px-1 font-mono", REMOVED_CLASS)}>removed</del>
          Deleted from the current version
        </span>
        <span className="inline-flex items-center gap-2">
          <ins className={cn("px-1 font-mono", ADDED_CLASS)}>added</ins>
          Inserted by the draft
        </span>
      </div>
    </div>
  );
}
