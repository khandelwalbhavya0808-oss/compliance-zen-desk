/**
 * Regulatory monitoring, compliance issues, AI analysis and human review.
 */
import { z } from "zod";

import { mutation, query } from "./rpc";
import { authorized, authorizedMutation } from "./guard";
import { enforceRateLimit, RATE_LIMITS } from "@/server/core/rate-limit";
import { auditAs, listAudit } from "@/server/domain/audit";
import {
  getChange,
  listChanges,
  listMonitoringRuns,
  listSources,
} from "@/server/domain/regulatory";
import { getIssueDetail, listIssues } from "@/server/domain/issues";
import { dismissIssue, openReview, submitReview } from "@/server/domain/reviews";
import { generateDraftForIssue, describeEngine } from "@/server/ai/service";
import { runMonitoringCheck } from "@/server/compliance/monitor";
import { listPackCoverage } from "@/server/compliance/registry";
import { ISSUE_STATUSES, ROLE_LABELS } from "@/shared/types";

export const listChangesFn = query
  .validator(
    z.object({
      status: z
        .enum(["detected", "assessing", "action_required", "in_review", "resolved", "monitoring"])
        .optional(),
      countryCode: z.string().length(2).optional(),
      relevantOnly: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("regulatory.list", "regulatory:read", (context) =>
      listChanges(context.organizationId, data),
    ),
  );

export const getChangeFn = query
  .validator(z.object({ changeId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorized("regulatory.get", "regulatory:read", async (context) => ({
      change: await getChange(context.organizationId, data.changeId),
      issues: await listIssues(context.organizationId, { changeId: data.changeId }),
      history: (await listAudit(context.organizationId, { entityId: data.changeId, limit: 20 }))
        .entries,
    })),
  );

export const getMonitoringStatusFn = query.handler(async () =>
  authorized("regulatory.monitoring_status", "regulatory:read", async () => ({
    sources: await listSources(),
    runs: await listMonitoringRuns(8),
    engine: describeEngine(),
    coverage: listPackCoverage(),
  })),
);

/**
 * Runs the monitoring pipeline now instead of waiting for the schedule. This is
 * the same code path the scheduler calls: it really fetches the sources, really
 * stores anything new, and really opens issues against affected contracts.
 */
export const runMonitoringFn = mutation
  .validator(z.object({ sourceIds: z.array(z.string().max(60)).max(20).optional() }))
  .handler(async ({ data }) =>
    authorizedMutation("regulatory.run_monitor", "regulatory:run_monitor", async (context) => {
      enforceRateLimit(RATE_LIMITS.monitoringRun, context.organizationId);

      const outcome = await runMonitoringCheck({
        triggeredBy: `${context.user.name} (manual)`,
        ...(data.sourceIds ? { sourceIds: data.sourceIds } : {}),
      });

      await auditAs(context, {
        action: "Ran monitoring check",
        entityType: "regulatory_source",
        entityId: outcome.runId,
        summary: `${outcome.sourcesChecked} sources checked`,
        metadata: {
          changesFound: outcome.changesFound,
          issuesCreated: outcome.issuesCreated,
          sourcesFailed: outcome.sourcesFailed,
          sourcesManual: outcome.sourcesManual,
        },
      });

      return outcome;
    }),
  );

export const listIssuesFn = query
  .validator(
    z.object({
      status: z.enum(ISSUE_STATUSES).optional(),
      changeId: z.string().max(60).optional(),
      contractId: z.string().max(60).optional(),
      employeeId: z.string().max(60).optional(),
      openOnly: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorized("issues.list", "issues:read", (context) => listIssues(context.organizationId, data)),
  );

export const getIssueFn = query
  .validator(z.object({ issueId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorized("issues.get", "issues:read", async (context) => ({
      issue: await getIssueDetail(context.organizationId, data.issueId),
      engine: describeEngine(),
      canApprove: context.can("reviews:approve"),
      canAnalyze: context.can("issues:analyze"),
      canDismiss: context.can("issues:dismiss"),
      history: (await listAudit(context.organizationId, { entityId: data.issueId, limit: 20 }))
        .entries,
    })),
  );

/**
 * Produces a drafted clause revision for an issue. The result is stored as a
 * draft awaiting review; it never modifies the contract.
 */
export const analyzeIssueFn = mutation
  .validator(z.object({ issueId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorizedMutation("issues.analyze", "issues:analyze", async (context) => {
      enforceRateLimit(RATE_LIMITS.aiAnalysis, context.organizationId);
      return generateDraftForIssue(context.organizationId, data.issueId, {
        userId: context.user.id,
        label: context.user.name,
        role: ROLE_LABELS[context.role],
      });
    }),
  );

export const openReviewFn = mutation
  .validator(z.object({ issueId: z.string().min(3).max(60) }))
  .handler(async ({ data }) =>
    authorizedMutation("reviews.open", "issues:open_review", async (context) => {
      await openReview(context, data.issueId);
      return { issueId: data.issueId, status: "in_review" as const };
    }),
  );

export const submitReviewFn = mutation
  .validator(
    z.object({
      issueId: z.string().min(3).max(60),
      decision: z.enum(["approved", "rejected", "changes_requested"]),
      comment: z.string().trim().max(2000).optional(),
      editedText: z.string().trim().max(20000).optional(),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("reviews.submit", "reviews:comment", (context) =>
      submitReview(context, {
        issueId: data.issueId,
        decision: data.decision,
        ...(data.comment ? { comment: data.comment } : {}),
        ...(data.editedText ? { editedText: data.editedText } : {}),
      }),
    ),
  );

export const dismissIssueFn = mutation
  .validator(
    z.object({
      issueId: z.string().min(3).max(60),
      reason: z.string().trim().min(5, "Record why this issue does not apply").max(500),
    }),
  )
  .handler(async ({ data }) =>
    authorizedMutation("issues.dismiss", "issues:dismiss", async (context) => {
      await dismissIssue(context, data.issueId, data.reason);
      return { issueId: data.issueId, status: "dismissed" as const };
    }),
  );
