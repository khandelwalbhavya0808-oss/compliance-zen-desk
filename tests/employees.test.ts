/**
 * Removing employees: "Mark as left" (keeps history, reversible) and
 * "Delete permanently" (owners and admins, for records added by mistake).
 * Runs against the seeded demo organisation on both database engines.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { newId } from "@/server/core/ids";
import { forbidden, notFound } from "@/server/core/errors";
import { seedDemoOrganization, DEMO_ORGANIZATION_SLUG } from "@/server/seed/demo";
import {
  deleteEmployeePermanently,
  getEmployee,
  listEmployees,
  markEmployeeLeft,
  reinstateEmployee,
} from "@/server/domain/employees";
import { createContractWithVersion } from "@/server/domain/contracts";
import { ingestContractVersion } from "@/server/documents/pipeline";
import { getDashboard } from "@/server/domain/dashboard";
import { createSupabaseStore, setDocumentStore } from "@/server/documents/storage";
import { can, type Permission } from "@/shared/permissions";
import type { Role } from "@/shared/types";
import type { RequestContext } from "@/server/auth/context";

let organizationId = "";
const users: Record<string, { id: string; name: string; email: string; role: Role }> = {};

function contextFor(key: string, organization = organizationId): RequestContext {
  const user = users[key];
  if (!user) throw new Error(`no user ${key}`);
  return {
    user: {
      id: user.id,
      organizationId: organization,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    organizationId: organization,
    sessionId: "test",
    role: user.role,
    can: (permission: Permission) => can(user.role, permission),
    require: (permission: Permission) => {
      if (!can(user.role, permission)) throw forbidden(`${user.role} lacks ${permission}`);
    },
    assertOwned: (row, what) => {
      if (!row || row.organization_id !== organization) throw notFound(what);
      return row;
    },
  };
}

async function employeeId(name: string): Promise<string> {
  const row = await getDb().get<{ id: string }>(
    "SELECT id FROM employees WHERE organization_id = ? AND name = ?",
    [organizationId, name],
  );
  if (!row) throw new Error(`no employee ${name}`);
  return row.id;
}

async function uploadable(): Promise<string[]> {
  // The upload form's employee list (listUncontractedEmployeesFn).
  const rows = await getDb().all<{ name: string }>(
    `SELECT e.name FROM employees e
     WHERE e.organization_id = ? AND e.status = 'active'
       AND NOT EXISTS (SELECT 1 FROM contracts c WHERE c.employee_id = e.id
                       AND c.status != 'archived' AND c.current_version_id IS NOT NULL)`,
    [organizationId],
  );
  return rows.map((row) => row.name);
}

const CONTRACT_TEXT = [
  "EMPLOYMENT CONTRACT",
  "1. Position",
  "The Employee is employed as Test Analyst and reports to the operations manager of the Company.",
  "2. Working hours",
  "The Employee works forty hours per week, Monday to Friday, at the Company's main office in Berlin.",
  "3. Holiday",
  "The Employee is entitled to thirty working days of paid annual leave in each calendar year.",
].join("\n");

beforeAll(async () => {
  await seedDemoOrganization();
  organizationId =
    (
      await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
        DEMO_ORGANIZATION_SLUG,
      ])
    )?.id ?? "";
  for (const key of ["priya", "anneke", "marcus", "julia"]) {
    const row = await getDb().get<{ id: string; name: string; email: string; role: Role }>(
      "SELECT id, name, email, role FROM users WHERE email = ?",
      [`${key}@northbeam.example`],
    );
    if (row) users[key] = row;
  }
});

describe("mark as left", () => {
  it("archives the contract, closes open issues and drops the person from active views", async () => {
    const oliver = await employeeId("Oliver Grant");
    const before = await getDashboard(organizationId);
    expect(await uploadable()).not.toContain("Oliver Grant");

    const result = await markEmployeeLeft(contextFor("anneke"), oliver, {
      leftOn: "2026-10-31",
      reason: "Resigned",
    });
    expect(result.contractsArchived).toBe(1);
    expect(result.issuesClosed).toBeGreaterThanOrEqual(1);

    const employee = await getEmployee(organizationId, oliver);
    expect(employee.status).toBe("left");
    expect(employee.leftOn).toBe("2026-10-31");
    expect(employee.complianceStatus).toBe("archived");

    const open = await getDb().get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM compliance_issues
       WHERE employee_id = ? AND status NOT IN ('approved', 'rejected', 'dismissed')`,
      [oliver],
    );
    expect(open?.count).toBe(0);

    const after = await getDashboard(organizationId);
    expect(after.activeContracts).toBe(before.activeContracts - 1);
    expect(after.employeesCovered).toBe(before.employeesCovered - 1);

    expect((await listEmployees(organizationId)).some((e) => e.name === "Oliver Grant")).toBe(
      false,
    );
    expect(
      (await listEmployees(organizationId, { includeLeft: true })).some(
        (e) => e.name === "Oliver Grant",
      ),
    ).toBe(true);

    const audit = await getDb().get<{ reason: string }>(
      "SELECT reason FROM audit_logs WHERE entity_id = ? AND action = 'Marked employee as left'",
      [oliver],
    );
    expect(audit?.reason).toBe("Resigned");
  });

  it("refuses a new contract version while the person has left", async () => {
    const oliver = await employeeId("Oliver Grant");
    const contract = await getDb().get<{ id: string }>(
      "SELECT id FROM contracts WHERE employee_id = ?",
      [oliver],
    );
    await expect(
      ingestContractVersion({
        organizationId,
        userId: users["anneke"]?.id ?? "",
        contractId: contract?.id ?? "",
        note: "New version",
        origin: "upload",
        text: CONTRACT_TEXT,
      }),
    ).rejects.toThrow(/archived because the employee has left/);
  });

  it("refuses to mark someone as left twice or before they started", async () => {
    await expect(
      markEmployeeLeft(contextFor("anneke"), await employeeId("Oliver Grant"), {
        leftOn: "2026-11-01",
      }),
    ).rejects.toThrow(/already marked/);
    await expect(
      markEmployeeLeft(contextFor("anneke"), await employeeId("Amelia Foster"), {
        leftOn: "2020-01-01",
      }),
    ).rejects.toThrow(/before the start date/);
  });

  it("reinstates: the contract and the issues the leave closed come back", async () => {
    const oliver = await employeeId("Oliver Grant");
    const result = await reinstateEmployee(contextFor("anneke"), oliver);
    expect(result.contractsRestored).toBe(1);
    expect(result.issuesReopened).toBeGreaterThanOrEqual(1);

    const employee = await getEmployee(organizationId, oliver);
    expect(employee.status).toBe("active");
    expect(employee.leftOn).toBeNull();
    // Oliver's issue had a draft, so it returns to "draft generated", not "detected".
    const issue = await getDb().get<{ status: string }>(
      "SELECT status FROM compliance_issues WHERE employee_id = ?",
      [oliver],
    );
    expect(issue?.status).toBe("draft_generated");
  });

  it("does not reopen issues that were dismissed for other reasons", async () => {
    const noah = await employeeId("Noah Carter");
    await getDb().run(
      "UPDATE compliance_issues SET status = 'dismissed', closed_at = '2026-01-01T00:00:00.000Z' WHERE employee_id = ?",
      [noah],
    );
    const left = await markEmployeeLeft(contextFor("anneke"), noah, { leftOn: "2026-10-31" });
    expect(left.issuesClosed).toBe(0);
    const back = await reinstateEmployee(contextFor("anneke"), noah);
    expect(back.issuesReopened).toBe(0);
    const issue = await getDb().get<{ status: string }>(
      "SELECT status FROM compliance_issues WHERE employee_id = ?",
      [noah],
    );
    expect(issue?.status).toBe("dismissed");
  });
});

describe("permissions and isolation", () => {
  it("lets a viewer do neither, and HR mark as left but not delete", async () => {
    const amelia = await employeeId("Amelia Foster");
    await expect(
      markEmployeeLeft(contextFor("marcus"), amelia, { leftOn: "2026-10-31" }),
    ).rejects.toThrow(/lacks employees:write/);
    await expect(
      deleteEmployeePermanently(contextFor("anneke"), amelia, "Amelia Foster"),
    ).rejects.toThrow(/lacks employees:delete/);
  });

  it("treats another organisation's employee as not found", async () => {
    const rival = newId("org");
    const now = new Date().toISOString();
    await getDb().run(
      `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
       VALUES (?, 'Rival', ?, 'trial', 0, ?, ?)`,
      [rival, `rival-${rival}`, now, now],
    );
    const amelia = await employeeId("Amelia Foster");
    await expect(
      markEmployeeLeft(contextFor("priya", rival), amelia, { leftOn: "2026-10-31" }),
    ).rejects.toThrow(/not found/i);
    await expect(
      deleteEmployeePermanently(contextFor("priya", rival), amelia, "Amelia Foster"),
    ).rejects.toThrow(/not found/i);
  });
});

describe("delete permanently", () => {
  it("needs the exact name, then removes the employee, contract history and stored files", async () => {
    const objects = new Map<string, Uint8Array>();
    setDocumentStore(
      createSupabaseStore({
        url: "https://project.supabase.co",
        serviceRoleKey: "key",
        bucket: "contracts",
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const path = decodeURIComponent(new URL(String(input)).pathname);
          const method = init?.method ?? "GET";
          if (method === "POST") {
            objects.set(path.replace("/storage/v1/object/", ""), new Uint8Array(1));
            return new Response("{}");
          }
          if (method === "DELETE") {
            const { prefixes } = JSON.parse(String(init?.body)) as { prefixes: string[] };
            for (const prefix of prefixes) objects.delete(`contracts/${prefix}`);
            return new Response("[]");
          }
          return new Response("{}", { status: 400 });
        }) as typeof fetch,
      }),
    );

    try {
      const owner = contextFor("priya");
      const created = await (
        await import("@/server/domain/employees")
      ).createEmployee({
        organizationId,
        name: "Test Mistake",
        jobTitle: "Analyst",
        countryCode: "DE",
        entityId: null,
        employmentType: "permanent",
        startDate: "2026-01-05",
      });
      const contract = await createContractWithVersion({
        organizationId,
        userId: owner.user.id,
        employeeId: created,
        title: "Employment contract",
        contractType: "Permanent",
        weeklyHours: 40,
        termMonths: null,
        governingLaw: "Germany",
        note: "Initial contract",
        file: { filename: "contract.txt", bytes: new TextEncoder().encode(CONTRACT_TEXT) },
      });
      expect(objects.size).toBe(1);

      await expect(deleteEmployeePermanently(owner, created, "Test Mistak")).rejects.toThrow(
        /full name exactly/,
      );

      const result = await deleteEmployeePermanently(owner, created, "Test Mistake");
      expect(result).toEqual({ contractsDeleted: 1, filesDeleted: 1 });
      expect(objects.size).toBe(0);

      const counts = await getDb().get<{
        employees: number;
        contracts: number;
        versions: number;
        documents: number;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM employees WHERE id = ?) AS employees,
           (SELECT COUNT(*) FROM contracts WHERE id = ?) AS contracts,
           (SELECT COUNT(*) FROM contract_versions WHERE contract_id = ?) AS versions,
           (SELECT COUNT(*) FROM documents d WHERE d.storage_key LIKE ?) AS documents`,
        [created, contract.contractId, contract.contractId, `${organizationId}/%`],
      );
      expect(counts).toMatchObject({ employees: 0, contracts: 0, versions: 0 });

      const audit = await getDb().get<{ summary: string; actor_label: string }>(
        "SELECT summary, actor_label FROM audit_logs WHERE entity_id = ? AND action = 'Deleted employee record'",
        [created],
      );
      expect(audit).toEqual({ summary: "Test Mistake", actor_label: owner.user.name });
    } finally {
      setDocumentStore(undefined);
    }
  });
});
