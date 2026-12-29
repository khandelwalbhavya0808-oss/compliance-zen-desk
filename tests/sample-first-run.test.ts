/**
 * Guided first run, end to end for brand-new organisations on a deployment
 * that has never run a monitoring check and has no demo seed — the state a
 * trial signs up into in production.
 *
 * The sample contract is uploaded through the real pipeline, so these tests
 * assert on what that pipeline produced: an encrypted stored file, classified
 * sections and issues opened by the verified UK rules. Nothing is inserted
 * directly.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

// signUp sets the session cookie, which needs a live HTTP request. Only that
// write is replaced; every other request helper is the real one.
vi.mock("@tanstack/react-start/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start/server")>()),
  setCookie: vi.fn(),
}));

import { ensureBootstrapped } from "@/server/bootstrap";
import { getDb } from "@/server/db/driver";
import { forbidden, notFound } from "@/server/core/errors";
import { signUp } from "@/server/auth/service";
import {
  createSampleContract,
  getSampleRecords,
  removeSampleData,
  SAMPLE_EMPLOYEE_REF,
} from "@/server/domain/sample";
import { generateDraftForIssue } from "@/server/ai/service";
import { can, type Permission } from "@/shared/permissions";
import type { Role } from "@/shared/types";
import type { RequestContext } from "@/server/auth/context";

function contextFor(
  user: { id: string; name: string; email: string; organizationId: string },
  role: Role,
): RequestContext {
  return {
    user: { ...user, role },
    organizationId: user.organizationId,
    sessionId: "test",
    role,
    can: (permission: Permission) => can(role, permission),
    require: (permission: Permission) => {
      if (!can(role, permission)) throw forbidden(`${role} lacks ${permission}`);
    },
    assertOwned: (row, what) => {
      if (!row || row.organization_id !== user.organizationId) throw notFound(what);
      return row;
    },
  };
}

let sequence = 0;
async function freshOrganization(role: Role = "owner"): Promise<RequestContext> {
  sequence += 1;
  const user = await signUp({
    organizationName: `Fernhill Studio ${sequence}`,
    name: `Trial User ${sequence}`,
    email: `trial-${sequence}@fernhill.example`,
    password: "a-long-trial-password-1",
  });
  return contextFor(user, role);
}

async function counts(organizationId: string) {
  const db = getDb();
  const one = async (sql: string) => (await db.get<{ n: number }>(sql, [organizationId]))?.n ?? 0;
  return {
    employees: await one("SELECT COUNT(*) AS n FROM employees WHERE organization_id = ?"),
    contracts: await one("SELECT COUNT(*) AS n FROM contracts WHERE organization_id = ?"),
    versions: await one("SELECT COUNT(*) AS n FROM contract_versions WHERE organization_id = ?"),
    documents: await one("SELECT COUNT(*) AS n FROM documents WHERE organization_id = ?"),
    issues: await one("SELECT COUNT(*) AS n FROM compliance_issues WHERE organization_id = ?"),
  };
}

beforeAll(async () => {
  await ensureBootstrapped();
});

describe("guided first run for a brand-new organisation", () => {
  let owner: RequestContext;

  beforeAll(async () => {
    owner = await freshOrganization();
  });

  it("starts with no staff or contracts, but with the verified UK provisions already on file", async () => {
    expect(await counts(owner.organizationId)).toEqual({
      employees: 0,
      contracts: 0,
      versions: 0,
      documents: 0,
      issues: 0,
    });
    // Recorded by the bootstrap, so a contract can be assessed before the
    // first monitoring pass: only verified provisions in force, no news.
    const provisions = await getDb().all<{ change_kind: string; verification_status: string }>(
      "SELECT change_kind, verification_status FROM regulatory_changes WHERE country_code = 'GB'",
    );
    expect(provisions.length).toBeGreaterThan(0);
    for (const row of provisions) {
      expect(row).toEqual({ change_kind: "baseline", verification_status: "verified" });
    }
  });

  it("one click opens at least one genuine compliance issue with its statutory citation", async () => {
    const result = await createSampleContract(owner);

    expect(result.created).toBe(true);
    expect(result.issuesOpened).toBeGreaterThanOrEqual(1);
    expect(result.issueId).not.toBeNull();

    const db = getDb();
    const issues = await db.all<{
      id: string;
      finding_type: string;
      legal_citation: string | null;
      rule_key: string | null;
      verification_status: string;
    }>(
      `SELECT i.id, i.finding_type, i.legal_citation, rc.rule_key, rc.verification_status
       FROM compliance_issues i JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
       WHERE i.organization_id = ? AND i.contract_id = ?`,
      [owner.organizationId, result.contractId],
    );
    expect(issues.map((issue) => issue.rule_key).sort()).toEqual([
      "gb.era.minimum-notice",
      "gb.wtr.annual-leave-minimum",
    ]);
    for (const issue of issues) {
      expect(issue.finding_type).toBe("discrepancy");
      expect(issue.verification_status).toBe("verified");
      expect(issue.legal_citation).toBeTruthy();
    }
    const citations = issues.map((issue) => issue.legal_citation).join(" | ");
    expect(citations).toMatch(/Working Time Regulations 1998/);
    expect(citations).toMatch(/Employment Rights Act 1996/);

    // The landing issue is one of them, and it belongs to this organisation.
    expect(issues.map((issue) => issue.id)).toContain(result.issueId);
  });

  it("went through the upload pipeline: a stored, encrypted file and classified sections", async () => {
    const records = await getSampleRecords(owner.organizationId);
    const db = getDb();
    const version = await db.get<{ origin: string; document_id: string | null }>(
      `SELECT v.origin, v.document_id FROM contract_versions v
       JOIN contracts c ON c.current_version_id = v.id WHERE c.id = ?`,
      [records!.contractId],
    );
    expect(version?.origin).toBe("upload");
    expect(version?.document_id).toBeTruthy();

    const document = await db.get<{ storage_key: string; encryption: string; filename: string }>(
      "SELECT storage_key, encryption, filename FROM documents WHERE id = ?",
      [version!.document_id],
    );
    expect(document?.encryption).toBe("aes-256-gcm");
    expect(document?.filename).toMatch(/\.txt$/);
    const blob = await db.get<{ data: Uint8Array }>(
      "SELECT data FROM document_blobs WHERE storage_key = ?",
      [document!.storage_key],
    );
    expect(Buffer.from(blob!.data).toString("utf8")).not.toContain("Holiday Entitlement");

    const categories = (
      await db.all<{ category: string }>(
        `SELECT s.category FROM contract_sections s
         JOIN contracts c ON c.current_version_id = s.contract_version_id WHERE c.id = ?`,
        [records!.contractId],
      )
    ).map((row) => row.category);
    expect(categories).toContain("leave");
    expect(categories.some((c) => c === "notice_period" || c === "termination")).toBe(true);
  });

  it("marks the employee and contract as sample data", async () => {
    const records = await getSampleRecords(owner.organizationId);
    const db = getDb();
    const employee = await db.get<{ is_demo: number; name: string; external_ref: string }>(
      "SELECT is_demo, name, external_ref FROM employees WHERE id = ?",
      [records!.employeeId],
    );
    expect(employee).toMatchObject({ is_demo: 1, external_ref: SAMPLE_EMPLOYEE_REF });
    expect(employee?.name).toMatch(/\(sample\)/);
    const contract = await db.get<{ is_demo: number }>(
      "SELECT is_demo FROM contracts WHERE id = ?",
      [records!.contractId],
    );
    expect(contract?.is_demo).toBe(1);
  });

  it("produces a draftable revision for the landing issue", async () => {
    const records = await getSampleRecords(owner.organizationId);
    const draft = await generateDraftForIssue(owner.organizationId, records!.issueId!, {
      userId: owner.user.id,
      label: owner.user.name,
      role: "Owner",
    });
    expect(draft.provider).toBe("rule-pack");
  });

  it("a second click creates nothing new", async () => {
    const before = await counts(owner.organizationId);
    const first = await getSampleRecords(owner.organizationId);

    const again = await createSampleContract(owner);

    expect(again.created).toBe(false);
    expect(again.employeeId).toBe(first!.employeeId);
    expect(again.contractId).toBe(first!.contractId);
    expect(await counts(owner.organizationId)).toEqual(before);
  });
});

describe("idempotency under a double click", () => {
  it("two simultaneous requests create one employee and one contract", async () => {
    const owner = await freshOrganization();
    const [a, b] = await Promise.all([createSampleContract(owner), createSampleContract(owner)]);

    expect(a.contractId).toBe(b.contractId);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    const after = await counts(owner.organizationId);
    expect(after.employees).toBe(1);
    expect(after.contracts).toBe(1);
    expect(after.documents).toBe(1);
  });
});

describe("permissions", () => {
  it("refuses roles without employees:write and contracts:upload, creating nothing", async () => {
    const owner = await freshOrganization();
    for (const role of ["viewer", "reviewer"] as const) {
      const context = contextFor({ ...owner.user, organizationId: owner.organizationId }, role);
      await expect(createSampleContract(context)).rejects.toMatchObject({ code: "forbidden" });
      await expect(removeSampleData(context)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect((await counts(owner.organizationId)).employees).toBe(0);
  });
});

describe("removing the sample", () => {
  // signUp allows five sign-ups per client per hour, so these two share.
  let owner: RequestContext;
  let other: RequestContext;

  beforeAll(async () => {
    owner = await freshOrganization();
    other = await freshOrganization();
    await createSampleContract(owner);
    await createSampleContract(other);
  });

  it("removes the sample employee, contract, file and issues in one action, keeping the audit trail", async () => {
    const db = getDb();
    const auditBefore = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_logs WHERE organization_id = ?",
      [owner.organizationId],
    );

    const result = await removeSampleData(owner);

    expect(result).toMatchObject({ removed: true, contractsDeleted: 1, filesDeleted: 1 });
    expect(await counts(owner.organizationId)).toEqual({
      employees: 0,
      contracts: 0,
      versions: 0,
      documents: 0,
      issues: 0,
    });
    expect(await getSampleRecords(owner.organizationId)).toBeNull();
    // Append-only: earlier entries stay, and the removal itself is recorded.
    const auditAfter = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_logs WHERE organization_id = ?",
      [owner.organizationId],
    );
    expect(auditAfter!.n).toBe(auditBefore!.n + 1);
    const removal = await db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_logs WHERE organization_id = ? AND action = 'Removed sample data'",
      [owner.organizationId],
    );
    expect(removal?.n).toBe(1);

    // Another organisation's sample is untouched.
    expect(await getSampleRecords(other.organizationId)).not.toBeNull();
    // And a second removal is a no-op.
    expect((await removeSampleData(owner)).removed).toBe(false);
  });

  it("never removes real staff", async () => {
    const db = getDb();
    await db.run(
      `INSERT INTO employees (id, organization_id, name, job_title, country_code, subdivision_code,
         employment_type, status, created_at, updated_at)
       VALUES ('emp_real_person', ?, 'Real Person', 'Engineer', 'GB', 'GB-ENG', 'permanent', 'active', ?, ?)`,
      [other.organizationId, new Date().toISOString(), new Date().toISOString()],
    );

    await removeSampleData(other);

    const remaining = await db.all<{ id: string }>(
      "SELECT id FROM employees WHERE organization_id = ?",
      [other.organizationId],
    );
    expect(remaining.map((row) => row.id)).toEqual(["emp_real_person"]);
  });
});
