/**
 * The India / US / UK sample organisation: nine employees, each with a contract,
 * each producing exactly the outcome the seed documents — and running the seed
 * again changes nothing.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { seedDemoOrganization, DEMO_ORGANIZATION_SLUG } from "@/server/seed/demo";
import { EXPANSION_PEOPLE } from "@/server/seed/expansion";
import { getDashboard } from "@/server/domain/dashboard";
import { listEmployees } from "@/server/domain/employees";
import { listIssues } from "@/server/domain/issues";
import { generateDraftForIssue } from "@/server/ai/service";

let organizationId = "";

interface IssueRow {
  external_ref: string;
  rule_key: string;
  finding_type: string;
  jurisdiction_code: string;
  legal_citation: string | null;
  status: string;
}

async function expansionIssues(): Promise<IssueRow[]> {
  return await getDb().all<IssueRow>(
    `SELECT e.external_ref, rc.rule_key, i.finding_type, i.jurisdiction_code, i.legal_citation, i.status
     FROM compliance_issues i
     JOIN employees e ON e.id = i.employee_id
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.organization_id = ? AND e.external_ref IS NOT NULL`,
    [organizationId],
  );
}

async function tableCounts(): Promise<Record<string, number>> {
  const tables = [
    "employees",
    "employment_entities",
    "contracts",
    "contract_versions",
    "regulatory_changes",
    "compliance_issues",
    "ai_drafts",
    "regulatory_sources",
  ];
  const counts: Array<[string, number]> = [];
  for (const table of tables) {
    const row = await getDb().get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`);
    counts.push([table, row?.count ?? 0]);
  }
  return Object.fromEntries(counts);
}

beforeAll(async () => {
  await seedDemoOrganization();
  organizationId =
    (
      await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
        DEMO_ORGANIZATION_SLUG,
      ])
    )?.id ?? "";
});

describe("jurisdiction expansion seed", () => {
  it("creates the nine employees with their subdivisions and one contract each", async () => {
    const rows = await getDb().all<{
      external_ref: string;
      subdivision_code: string;
      contracts: number;
    }>(
      `SELECT e.external_ref, e.subdivision_code,
              (SELECT COUNT(*) FROM contracts c WHERE c.employee_id = e.id AND c.status = 'active') AS contracts
       FROM employees e WHERE e.organization_id = ? AND e.external_ref IS NOT NULL`,
      [organizationId],
    );
    expect(rows).toHaveLength(9);
    for (const person of EXPANSION_PEOPLE) {
      const row = rows.find((r) => r.external_ref === person.ref);
      expect(row, person.name).toBeDefined();
      expect(row?.subdivision_code).toBe(person.subdivisionCode);
      expect(row?.contracts, person.name).toBe(1);
    }
  });

  it.each(EXPANSION_PEOPLE.map((person) => [person.name, person] as const))(
    "%s gets the documented outcome",
    async (_name, person) => {
      const issues = (await expansionIssues()).filter((issue) => issue.external_ref === person.ref);
      if (person.expected.kind === "none") {
        expect(issues).toEqual([]);
        return;
      }
      expect(issues).toHaveLength(1);
      expect(issues[0]?.rule_key).toBe(person.expected.ruleKey);
      expect(issues[0]?.finding_type).toBe(person.expected.findingType);
      expect(issues[0]?.jurisdiction_code).toBe(person.subdivisionCode);
      expect(issues[0]?.legal_citation).toBeTruthy();
    },
  );

  it("cites the Northern Ireland instrument for George and the GB instrument for Oliver", async () => {
    const issues = await expansionIssues();
    expect(issues.find((i) => i.external_ref === "demo:george")?.legal_citation).toMatch(
      /Employment Rights \(Northern Ireland\) Order 1996.*Article 118/,
    );
    expect(issues.find((i) => i.external_ref === "demo:oliver")?.legal_citation).toMatch(
      /Working Time Regulations 1998/,
    );
  });

  it("drafts the two discrepancies the workflow walks through, and nothing else", async () => {
    const drafted = await getDb().all<{
      external_ref: string;
      provider: string;
      legal_citation: string;
    }>(
      `SELECT e.external_ref, d.provider, d.legal_citation
       FROM ai_drafts d
       JOIN compliance_issues i ON i.id = d.compliance_issue_id
       JOIN employees e ON e.id = i.employee_id
       WHERE d.organization_id = ? AND e.external_ref IS NOT NULL`,
      [organizationId],
    );
    expect(drafted.map((d) => d.external_ref).sort()).toEqual(["demo:ethan", "demo:oliver"]);
    for (const draft of drafted) {
      expect(draft.provider).toBe("rule-pack");
      expect(draft.legal_citation).toBeTruthy();
    }
  });

  it("refuses to draft an issue that needs information", async () => {
    const aarav = (await listIssues(organizationId)).find(
      (issue) => issue.employeeName === "Aarav Mehta",
    );
    expect(aarav?.findingType).toBe("needs_information");
    expect(aarav?.missingInformation.length).toBeGreaterThan(0);
    await expect(
      generateDraftForIssue(organizationId, aarav?.id ?? "", {
        userId: null,
        label: "Test",
        role: "HR",
      }),
    ).rejects.toThrow(/More information is needed/);
  });

  it("reports unmonitored contracts as not assessed and never as compliant", async () => {
    const oskar = (await listEmployees(organizationId)).find((e) => e.name === "Oskar Lind");
    expect(oskar?.complianceStatus).toBe("not_assessed");

    const dashboard = await getDashboard(organizationId);
    expect(dashboard.notAssessedContracts).toBeGreaterThanOrEqual(1);
    expect(dashboard.compliantContracts + dashboard.notAssessedContracts).toBeLessThanOrEqual(
      dashboard.activeContracts - dashboard.contractsAffected,
    );
  });

  it("is idempotent: seeding again changes no counts", async () => {
    const before = await tableCounts();
    await seedDemoOrganization();
    await seedDemoOrganization();
    expect(await tableCounts()).toEqual(before);
  });
});
