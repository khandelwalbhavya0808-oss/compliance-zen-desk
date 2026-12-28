/**
 * An approval's audit entry carries the reviewer's stated justification as its
 * reason, with the regulation kept alongside as context. Without a comment the
 * regulation remains the reason. Runs against the seeded demo organisation.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { forbidden, notFound } from "@/server/core/errors";
import { seedDemoOrganization, DEMO_ORGANIZATION_SLUG } from "@/server/seed/demo";
import { submitReview } from "@/server/domain/reviews";
import { listAudit } from "@/server/domain/audit";
import { can, type Permission } from "@/shared/permissions";
import type { Role } from "@/shared/types";
import type { RequestContext } from "@/server/auth/context";

let organizationId = "";
let julia: RequestContext;

function contextFor(user: { id: string; name: string; email: string; role: Role }): RequestContext {
  return {
    user: { ...user, organizationId },
    organizationId,
    sessionId: "test",
    role: user.role,
    can: (permission: Permission) => can(user.role, permission),
    require: (permission: Permission) => {
      if (!can(user.role, permission)) throw forbidden(`${user.role} lacks ${permission}`);
    },
    assertOwned: (row, what) => {
      if (!row || row.organization_id !== organizationId) throw notFound(what);
      return row;
    },
  };
}

/** Issues that still have an open draft, with the regulation each one cites. */
async function approvableIssues(): Promise<Array<{ id: string; regulation: string }>> {
  return getDb().all<{ id: string; regulation: string }>(
    `SELECT DISTINCT i.id, rc.source_reference AS regulation
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     JOIN ai_drafts d ON d.compliance_issue_id = i.id AND d.superseded_at IS NULL
     WHERE i.organization_id = ? AND i.status NOT IN ('approved', 'rejected', 'dismissed')
     ORDER BY i.id`,
    [organizationId],
  );
}

async function approvalEntry(versionId: string) {
  const row = await getDb().get<{ reason: string | null; metadata: string; user_id: string }>(
    `SELECT reason, metadata, user_id FROM audit_logs
     WHERE organization_id = ? AND action = 'Approved clause update' AND entity_id = ?`,
    [organizationId, versionId],
  );
  if (!row) throw new Error(`no approval entry for ${versionId}`);
  return { ...row, metadata: JSON.parse(row.metadata) as Record<string, unknown> };
}

beforeAll(async () => {
  await seedDemoOrganization();
  organizationId =
    (
      await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
        DEMO_ORGANIZATION_SLUG,
      ])
    )?.id ?? "";
  const user = await getDb().get<{ id: string; name: string; email: string; role: Role }>(
    "SELECT id, name, email, role FROM users WHERE email = 'julia@northbeam.example'",
  );
  if (!user) throw new Error("demo user julia missing");
  julia = contextFor(user);
});

describe("approval audit entry", () => {
  it("records the reviewer's comment as the reason, keeping the regulation as context", async () => {
    const [issue] = await approvableIssues();
    if (!issue) throw new Error("the demo has no issue with an open draft");
    const comment =
      "Confirmed with outside counsel that the allowance wording satisfies the decree.";

    const result = await submitReview(julia, {
      issueId: issue.id,
      decision: "approved",
      comment,
    });
    expect(result.newVersionId).toBeTruthy();

    const entry = await approvalEntry(result.newVersionId ?? "");
    expect(entry.reason).toBe(comment);
    expect(entry.metadata["regulation"]).toBe(issue.regulation);
    expect(entry.user_id).toBe(julia.user.id);

    // And it is what the audit trail shows a reader.
    const { entries } = await listAudit(organizationId, { entityId: result.newVersionId ?? "" });
    const shown = entries.find(
      (e) => e.action === "Approved clause update" && e.entityId === result.newVersionId,
    );
    expect(shown?.reason).toBe(comment);
    expect(shown?.metadata["regulation"]).toBe(issue.regulation);

    // The comment is stored exactly as on the review record — nothing wider.
    const review = await getDb().get<{ comment: string | null }>(
      "SELECT comment FROM reviews WHERE issue_id = ? AND decision = 'approved'",
      [issue.id],
    );
    expect(review?.comment).toBe(comment);
  });

  it("falls back to the regulation when no comment is given", async () => {
    const [, ...rest] = await approvableIssues();
    const issue = rest[0] ?? (await approvableIssues())[0];
    if (!issue) throw new Error("the demo has no second issue with an open draft");

    const result = await submitReview(julia, { issueId: issue.id, decision: "approved" });
    const entry = await approvalEntry(result.newVersionId ?? "");
    expect(entry.reason).toBe(issue.regulation);
    expect(entry.reason).not.toBe("");
  });

  it("treats a blank comment as no comment", async () => {
    const [issue] = await approvableIssues();
    if (!issue) throw new Error("the demo has no remaining issue with an open draft");

    const result = await submitReview(julia, {
      issueId: issue.id,
      decision: "approved",
      comment: "   ",
    });
    const entry = await approvalEntry(result.newVersionId ?? "");
    expect(entry.reason).toBe(issue.regulation);
  });
});
