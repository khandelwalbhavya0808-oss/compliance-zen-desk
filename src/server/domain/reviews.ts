/**
 * Human review — the only path to a new live contract version.
 *
 * Nothing else in this codebase writes `contracts.current_version_id` for a
 * regulatory revision. A draft becomes a version when a person with the
 * `reviews:approve` permission approves it, and that act produces, in one
 * transaction: a review record, a new version through the normal document
 * pipeline, a closed issue, an audit entry with the version transition, and a
 * notification. Approving is deliberately the heaviest operation in the system.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { AppError, notFound, workflowState } from "../core/errors";
import { notify } from "../notifications/dispatcher";
import { auditAs } from "./audit";
import { ingestContractVersion } from "../documents/pipeline";
import type { RequestContext } from "../auth/context";
import type { ReviewDecision } from "@/shared/types";

interface IssueRow {
  id: string;
  organization_id: string;
  status: string;
  contract_id: string;
  contract_version_id: string;
  employee_id: string;
  section_id: string | null;
  affected_clause: string;
  change_title: string;
  change_source: string;
  change_topic: string;
  employee_name: string;
  current_version_id: string | null;
  current_version_label: string | null;
}

interface DraftRow {
  id: string;
  original_text: string;
  suggested_text: string;
  provider: string;
  model: string;
  confidence: number;
}

async function loadIssue(organizationId: string, issueId: string): Promise<IssueRow> {
  const row = await getDb().get<IssueRow>(
    `SELECT i.id, i.organization_id, i.status, i.contract_id, i.contract_version_id, i.employee_id,
            i.section_id, i.affected_clause,
            rc.title AS change_title, rc.source_reference AS change_source, rc.topic AS change_topic,
            e.name AS employee_name,
            c.current_version_id,
            v.label AS current_version_label
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     JOIN employees e ON e.id = i.employee_id
     JOIN contracts c ON c.id = i.contract_id
     LEFT JOIN contract_versions v ON v.id = c.current_version_id
     WHERE i.id = ? AND i.organization_id = ?`,
    [issueId, organizationId],
  );
  if (!row) throw notFound("Compliance issue");
  return row;
}

async function loadCurrentDraft(organizationId: string, issueId: string): Promise<DraftRow> {
  const row = await getDb().get<DraftRow>(
    `SELECT id, original_text, suggested_text, provider, model, confidence
     FROM ai_drafts
     WHERE compliance_issue_id = ? AND organization_id = ? AND superseded_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [issueId, organizationId],
  );
  if (!row)
    throw workflowState("There is no draft to review on this issue yet. Run the analysis first.");
  return row;
}

/** Moves an issue into active review so the queue shows who is holding it. */
export async function openReview(context: RequestContext, issueId: string): Promise<void> {
  const issue = await loadIssue(context.organizationId, issueId);
  if (issue.status === "approved" || issue.status === "rejected" || issue.status === "dismissed") {
    throw workflowState("This issue is already closed.");
  }

  await getDb().run(
    "UPDATE compliance_issues SET status = 'in_review', updated_at = ? WHERE id = ?",
    [new Date().toISOString(), issueId],
  );

  await auditAs(context, {
    action: "Opened review",
    entityType: "compliance_issue",
    entityId: issueId,
    summary: `${issue.change_topic} — ${issue.employee_name}`,
    metadata: { contractId: issue.contract_id },
    reason: issue.change_title,
  });

  await notify({
    organizationId: context.organizationId,
    type: "review_required",
    title: `Review opened — ${issue.change_topic}`,
    body: `${context.user.name} opened the review for ${issue.employee_name}. A legal decision is needed before the effective date.`,
    entityType: "compliance_issue",
    entityId: issueId,
    link: `/app/issues/${issueId}`,
  });
}

/**
 * Rebuilds the full contract text with the approved clause in place.
 * Falls back to appending an amendment block if the original wording can no
 * longer be located — losing the change silently would be worse than an
 * explicit amendment.
 */
function applyClauseToText(
  fullText: string,
  originalClause: string,
  approvedClause: string,
  heading: string,
): string {
  if (fullText.includes(originalClause)) return fullText.replace(originalClause, approvedClause);
  return `${fullText}\n\n${heading} (as amended)\n${approvedClause}`;
}

export interface SubmitReviewInput {
  issueId: string;
  decision: ReviewDecision;
  comment?: string;
  /** A reviewer's edit of the drafted wording. Their text wins over the draft. */
  editedText?: string;
}

export interface SubmitReviewResult {
  issueId: string;
  decision: ReviewDecision;
  newVersionId: string | null;
  newVersionLabel: string | null;
}

export async function submitReview(
  context: RequestContext,
  input: SubmitReviewInput,
): Promise<SubmitReviewResult> {
  const db = getDb();
  const issue = await loadIssue(context.organizationId, input.issueId);

  if (issue.status === "approved") throw workflowState("This issue has already been approved.");
  if (issue.status === "dismissed")
    throw workflowState("This issue was dismissed. Reopen it to review again.");

  const draft = await loadCurrentDraft(context.organizationId, input.issueId);
  const now = new Date().toISOString();
  const reviewId = newId("rev");

  if (input.decision === "changes_requested") {
    context.require("reviews:comment");
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO reviews (id, organization_id, issue_id, ai_draft_id, reviewer_id, decision, comment, created_at)
         VALUES (?, ?, ?, ?, ?, 'changes_requested', ?, ?)`,
        [
          reviewId,
          context.organizationId,
          input.issueId,
          draft.id,
          context.user.id,
          input.comment ?? null,
          now,
        ],
      );
      await db.run(
        "UPDATE compliance_issues SET status = 'in_review', updated_at = ? WHERE id = ?",
        [now, input.issueId],
      );
    });

    await auditAs(context, {
      action: "Sent draft back for edits",
      entityType: "review",
      entityId: reviewId,
      summary: `${issue.change_topic} — ${issue.employee_name}`,
      metadata: { issueId: input.issueId, draftId: draft.id },
      reason: input.comment ?? issue.change_title,
    });

    return {
      issueId: input.issueId,
      decision: input.decision,
      newVersionId: null,
      newVersionLabel: null,
    };
  }

  if (input.decision === "rejected") {
    context.require("reviews:approve");
    await db.transaction(async () => {
      await db.run(
        `INSERT INTO reviews (id, organization_id, issue_id, ai_draft_id, reviewer_id, decision, comment, created_at)
         VALUES (?, ?, ?, ?, ?, 'rejected', ?, ?)`,
        [
          reviewId,
          context.organizationId,
          input.issueId,
          draft.id,
          context.user.id,
          input.comment ?? null,
          now,
        ],
      );
      await db.run("UPDATE ai_drafts SET status = 'rejected' WHERE id = ?", [draft.id]);
      await db.run(
        "UPDATE compliance_issues SET status = 'rejected', closed_at = ?, updated_at = ? WHERE id = ?",
        [now, now, input.issueId],
      );
    });

    await auditAs(context, {
      action: "Rejected draft",
      entityType: "review",
      entityId: reviewId,
      summary: `${issue.change_topic} — ${issue.employee_name}`,
      metadata: { issueId: input.issueId, draftId: draft.id },
      reason: input.comment ?? "Draft rejected; contract left on its current version",
    });

    return {
      issueId: input.issueId,
      decision: input.decision,
      newVersionId: null,
      newVersionLabel: null,
    };
  }

  /* ------------------------------------------------------------ approval --- */

  context.require("reviews:approve");
  if (!issue.current_version_id)
    throw workflowState("This contract has no current version to amend.");

  const approvedClause = (input.editedText ?? draft.suggested_text).trim();
  if (approvedClause.length < 40) {
    throw new AppError("validation_failed", "The approved clause is too short to publish.", {
      fields: [{ path: "editedText", message: "Provide the full clause wording" }],
    });
  }

  const currentText = await db.get<{ extracted_text: string }>(
    "SELECT extracted_text FROM contract_versions WHERE id = ? AND organization_id = ?",
    [issue.current_version_id, context.organizationId],
  );
  if (!currentText) throw notFound("Contract version");

  const section = await db.get<{ heading: string }>(
    "SELECT heading FROM contract_sections WHERE id = ?",
    [issue.section_id ?? ""],
  );
  const heading = section?.heading ?? "Amended clause";

  const nextText = applyClauseToText(
    currentText.extracted_text,
    draft.original_text,
    approvedClause,
    heading,
  );

  const ingest = await ingestContractVersion({
    organizationId: context.organizationId,
    userId: context.user.id,
    contractId: issue.contract_id,
    note: `${issue.change_topic} — approved by ${context.user.name}`,
    origin: "ai_revision",
    sourceIssueId: input.issueId,
    text: nextText,
  });

  await db.transaction(async () => {
    await db.run(
      `INSERT INTO reviews
         (id, organization_id, issue_id, ai_draft_id, reviewer_id, decision, comment, approved_text,
          resulting_version_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)`,
      [
        reviewId,
        context.organizationId,
        input.issueId,
        draft.id,
        context.user.id,
        input.comment ?? null,
        approvedClause,
        ingest.versionId,
        now,
      ],
    );
    await db.run("UPDATE ai_drafts SET status = 'approved' WHERE id = ?", [draft.id]);
    await db.run(
      "UPDATE compliance_issues SET status = 'approved', closed_at = ?, updated_at = ? WHERE id = ?",
      [now, now, input.issueId],
    );
    await db.run("UPDATE contracts SET last_reviewed_at = ?, updated_at = ? WHERE id = ?", [
      now,
      now,
      issue.contract_id,
    ]);
  });

  await auditAs(context, {
    action: "Approved clause update",
    entityType: "contract_version",
    entityId: ingest.versionId,
    summary: `${issue.employee_name} — ${heading}`,
    metadata: {
      issueId: input.issueId,
      draftId: draft.id,
      contractId: issue.contract_id,
      provider: draft.provider,
      model: draft.model,
      edited:
        input.editedText !== undefined && input.editedText.trim() !== draft.suggested_text.trim(),
      // The legal basis, kept as context next to the reviewer's own reason.
      regulation: issue.change_source,
    },
    fromVersion: issue.current_version_label,
    toVersion: ingest.label,
    // The reviewer's stated justification is the reason the change was
    // approved; without one, the regulation that prompted it.
    reason: input.comment?.trim() || issue.change_source,
  });

  await notify({
    organizationId: context.organizationId,
    type: "contract_approved",
    title: `${issue.employee_name} — contract updated to ${ingest.label}`,
    body: `${context.user.name} approved the revision for ${issue.change_topic}. The previous version remains retrievable from the contract's history.`,
    entityType: "contract",
    entityId: issue.contract_id,
    link: `/app/contracts/${issue.contract_id}`,
  });

  return {
    issueId: input.issueId,
    decision: "approved",
    newVersionId: ingest.versionId,
    newVersionLabel: ingest.label,
  };
}

export async function dismissIssue(
  context: RequestContext,
  issueId: string,
  reason: string,
): Promise<void> {
  context.require("issues:dismiss");
  const issue = await loadIssue(context.organizationId, issueId);
  if (issue.status === "approved") throw workflowState("An approved issue cannot be dismissed.");

  const now = new Date().toISOString();
  await getDb().run(
    "UPDATE compliance_issues SET status = 'dismissed', closed_at = ?, updated_at = ? WHERE id = ?",
    [now, now, issueId],
  );

  await auditAs(context, {
    action: "Dismissed compliance issue",
    entityType: "compliance_issue",
    entityId: issueId,
    summary: `${issue.change_topic} — ${issue.employee_name}`,
    metadata: { contractId: issue.contract_id },
    reason,
  });
}
