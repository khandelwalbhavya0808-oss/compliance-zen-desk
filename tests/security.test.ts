/**
 * Organisation isolation and server-side validation. A second organisation must
 * not be able to read, list or reference anything belonging to the first, and
 * subdivision rules are enforced by the server, not the form.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { newId } from "@/server/core/ids";
import { seedDemoOrganization, DEMO_ORGANIZATION_SLUG } from "@/server/seed/demo";
import { createEmployee, getEmployee, listEmployees } from "@/server/domain/employees";
import { getIssueDetail, listIssues } from "@/server/domain/issues";
import { getContractSummary, getVersionText, listContracts } from "@/server/domain/contracts";
import { listChanges } from "@/server/domain/regulatory";
import { getDashboard } from "@/server/domain/dashboard";
import { getDocumentMeta, readDocument, storeDocument } from "@/server/documents/storage";
import { validateUpload } from "@/server/documents/validate";

let northbeam = "";
let rival = "";

beforeAll(async () => {
  await seedDemoOrganization();
  northbeam =
    (
      await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
        DEMO_ORGANIZATION_SLUG,
      ])
    )?.id ?? "";

  rival = newId("org");
  const now = new Date().toISOString();
  await getDb().run(
    `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
     VALUES (?, 'Rival Ltd', 'rival', 'trial', 0, ?, ?)`,
    [rival, now, now],
  );
});

describe("cross-organisation isolation", () => {
  it("lists nothing from another organisation", async () => {
    expect(await listEmployees(rival)).toEqual([]);
    expect((await listContracts(rival)).contracts).toEqual([]);
    expect(await listIssues(rival)).toEqual([]);
    expect((await getDashboard(rival)).activeContracts).toBe(0);
  });

  it("reports another organisation's records as not found", async () => {
    const issue = (await listIssues(northbeam))[0];
    const contract = (await listContracts(northbeam)).contracts[0];
    const employee = (await listEmployees(northbeam))[0];
    expect(issue && contract && employee).toBeTruthy();

    await expect(getIssueDetail(rival, issue?.id ?? "")).rejects.toThrow(/not found/i);
    await expect(getContractSummary(rival, contract?.id ?? "")).rejects.toThrow(/not found/i);
    await expect(getEmployee(rival, employee?.id ?? "")).rejects.toThrow(/not found/i);

    const versionId = (
      await getDb().get<{ current_version_id: string }>(
        "SELECT current_version_id FROM contracts WHERE id = ?",
        [contract?.id ?? ""],
      )
    )?.current_version_id;
    await expect(getVersionText(rival, versionId ?? "")).rejects.toThrow(/not found/i);
  });

  it("prevents cross-organisation document access", async () => {
    const upload = validateUpload(
      "contract.txt",
      new TextEncoder().encode("EMPLOYMENT CONTRACT\nSample."),
    );
    const stored = await storeDocument(northbeam, null, upload);
    expect((await getDocumentMeta(northbeam, stored.id)).filename).toBe("contract.txt");
    await expect(getDocumentMeta(rival, stored.id)).rejects.toThrow(/not found/i);
    await expect(readDocument(rival, stored.id)).rejects.toThrow(/not found/i);
  });

  it("scopes change issue counts to the calling organisation", async () => {
    const rivalView = (await listChanges(rival)).filter((change) => change.affectedContracts > 0);
    expect(rivalView).toEqual([]);
  });

  it("rejects an employing entity that belongs to another organisation", async () => {
    const entity = await getDb().get<{ id: string }>(
      "SELECT id FROM employment_entities WHERE organization_id = ? LIMIT 1",
      [northbeam],
    );
    await expect(
      createEmployee({
        organizationId: rival,
        name: "Spy",
        jobTitle: "Analyst",
        countryCode: "DE",
        entityId: entity?.id ?? null,
        employmentType: "permanent",
        startDate: null,
      }),
    ).rejects.toThrow(/does not belong to your organisation/);
  });
});

describe("subdivision validation", () => {
  const base = {
    organizationId: "",
    name: "New Hire",
    jobTitle: "Engineer",
    entityId: null,
    employmentType: "permanent" as const,
    startDate: null,
  };

  it("requires a valid state for the United States", async () => {
    await expect(
      createEmployee({ ...base, organizationId: rival, countryCode: "US" }),
    ).rejects.toThrow(/Select the state/);
    await expect(
      createEmployee({
        ...base,
        organizationId: rival,
        countryCode: "US",
        subdivisionCode: "US-XX",
      }),
    ).rejects.toThrow(/Select the state/);
    await expect(
      createEmployee({
        ...base,
        organizationId: rival,
        countryCode: "US",
        subdivisionCode: "GB-ENG",
      }),
    ).rejects.toThrow(/Select the state/);
  });

  it("rejects a subdivision for a country that is not assessed by subdivision", async () => {
    await expect(
      createEmployee({
        ...base,
        organizationId: rival,
        countryCode: "DE",
        subdivisionCode: "US-CA",
      }),
    ).rejects.toThrow(/not assessed by subdivision/);
  });

  it("stores a valid subdivision", async () => {
    const id = await createEmployee({
      ...base,
      organizationId: rival,
      countryCode: "GB",
      subdivisionCode: "GB-WLS",
    });
    expect((await getEmployee(rival, id)).subdivisionName).toBe("Wales");
  });
});
