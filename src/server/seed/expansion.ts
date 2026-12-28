/**
 * India, United States and United Kingdom sample workforce.
 *
 * Nine employees, one contract each, put through the same pipeline as an
 * upload: the document is segmented and classified, verified provisions are
 * loaded by the monitor, and the applicability engine decides — per contract
 * and per jurisdiction — whether there is an issue. Nothing is written straight
 * into a results table.
 *
 * Idempotent: employees are keyed by `external_ref`, entities by name, and every
 * step checks before it writes, so running it on every boot (or on a database
 * seeded before this expansion existed) adds what is missing and nothing else.
 *
 * The contracts are illustrative sample documents. The figures in them are the
 * sample employer's contractual terms, not statements of law.
 *
 * Expected outcomes (asserted by the seed test):
 *
 *   Aarav Mehta     IN-KA  needs information — gratuity exclusion; whether the
 *                          Code on Social Security applies turns on headcount.
 *   Ananya Kapoor   IN-MH  no issue — gratuity follows the Code.
 *   Rohan Verma     IN-DL  no issue — no gratuity clause; state topics are not
 *                          assessed (registered as unverified).
 *   Ethan Brooks    US-CA  discrepancy — post-employment noncompete (B&P §16600);
 *                          rule-pack draft generated.
 *   Olivia Bennett  US-NY  no issue — the same noncompete clause, but the
 *                          California rule does not reach New York.
 *   Noah Carter     US-TX  needs information — "not eligible for overtime"
 *                          without a recorded FLSA exemption classification.
 *   Oliver Grant    GB-ENG discrepancy — 20 days' leave including bank holidays
 *                          (WTR 1998); rule-pack draft generated.
 *   Amelia Foster   GB-SCT no issue — 30 days including public holidays.
 *   George Wilson   GB-NIR discrepancy — three days' notice (ER(NI)O 1996
 *                          Art. 118), cited under the Northern Ireland instrument.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { bootstrapJurisdictions, runMonitoringCheck } from "../compliance/monitor";
import { getPack } from "../compliance/registry";
import { createEmployee } from "../domain/employees";
import { createContractWithVersion } from "../domain/contracts";
import { generateDraftForIssue } from "../ai/service";
import { recordAudit } from "../domain/audit";
import { ROLE_LABELS } from "@/shared/types";

export type ExpectedOutcome =
  | { kind: "none" }
  | { kind: "issue"; ruleKey: string; findingType: "discrepancy" | "needs_information" };

export interface ExpansionPerson {
  ref: string;
  name: string;
  jobTitle: string;
  countryCode: "IN" | "US" | "GB";
  subdivisionCode: string;
  startDate: string;
  weeklyHours: number;
  template: (input: TemplateInput) => string;
  terms: Record<string, string>;
  expected: ExpectedOutcome;
  draft?: boolean;
}

interface TemplateInput {
  employeeName: string;
  jobTitle: string;
  entityName: string;
  startDate: string;
  weeklyHours: number;
  terms: Record<string, string>;
}

const ENTITIES: Record<"IN" | "US" | "GB", string> = {
  IN: "Northbeam India Private Limited",
  US: "Northbeam Inc.",
  GB: "Northbeam UK Ltd",
};

function longDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

/* ---------------------------------------------------------- templates --- */

function indiaContract(input: TemplateInput): string {
  const t = input.terms;
  return `EMPLOYMENT AGREEMENT

1. Parties
This agreement is made between ${input.entityName}, having its registered office in ${t["city"]} (the "Company"), and ${input.employeeName} (the "Employee").

2. Designation and Duties
The Employee is appointed to the position of ${input.jobTitle} and shall perform the duties reasonably assigned to that role, reporting to the head of the department.

3. Commencement
The Employee's employment commenced on ${longDate(input.startDate)} and continues until terminated in accordance with this agreement.

4. Working Hours
The Employee's normal working hours are ${input.weeklyHours} hours per week, Monday to Friday, at the Company's ${t["city"]} office.

5. Remuneration
The Employee shall receive a gross annual salary of ${t["salary"]}, payable monthly in arrears, subject to deductions required by law.

6. Leave
The Employee is entitled to eighteen (18) days of paid annual leave and twelve (12) days of casual and sick leave in each calendar year, in addition to declared public holidays.

7. Benefits and Gratuity
The Employee shall be enrolled in the Company's group health insurance scheme and in provident fund benefits as applicable. ${t["gratuity"]}

8. Notice Period
After confirmation, either party may terminate this agreement by giving two (2) months' written notice or salary in lieu of notice.

9. Confidentiality
The Employee shall keep confidential all trade secrets and confidential information of the Company during and after the employment.

10. Governing Law
This agreement is governed by the laws of India, and the courts at ${t["city"]} have jurisdiction.`;
}

function usContract(input: TemplateInput): string {
  const t = input.terms;
  return `EMPLOYMENT AGREEMENT

1. Parties
This agreement is made between ${input.entityName}, a Delaware corporation (the "Company"), and ${input.employeeName} (the "Employee").

2. Position and Duties
The Employee is employed as ${input.jobTitle}, working from the Company's ${t["city"]} office, and shall perform the duties reasonably assigned to that position.

3. At-Will Employment
The Employee's employment began on ${longDate(input.startDate)}. Employment is at will, and either party may end the employment at any time, with or without cause.

4. Working Hours and Overtime
The Employee's regular working hours are ${input.weeklyHours} hours per week, Monday to Friday. ${t["overtime"]}

5. Compensation
The Employee will receive a base salary of ${t["salary"]} per year, paid semi-monthly, less applicable withholdings.

6. Paid Time Off
The Employee accrues fifteen (15) days of paid vacation per year, in addition to Company holidays, in accordance with the Company's time-off policy.

7. Benefits
The Employee is eligible to participate in the Company's health insurance and retirement benefits plans on the terms of those plans.

8. Confidentiality
The Employee shall not disclose the Company's confidential information or trade secrets during or after employment.

9. Non-Compete Covenant
During employment and for a period of twelve (12) months following the termination of employment for any reason, the Employee shall not directly or indirectly engage in, or work for, any competing business anywhere in the United States.

10. Governing Law
This agreement is governed by the laws of the State of ${t["state"]}.`;
}

function ukContract(input: TemplateInput): string {
  const t = input.terms;
  return `CONTRACT OF EMPLOYMENT

1. Parties
This contract is made between ${input.entityName}, whose registered office is in London (the "Company"), and ${input.employeeName} (the "Employee").

2. Job Title and Duties
The Employee is employed as ${input.jobTitle} and shall carry out the duties reasonably assigned to that position from the Company's ${t["city"]} office.

3. Start of Employment
The Employee's employment began on ${longDate(input.startDate)}, which is also the start of their period of continuous employment.

4. Hours of Work
The Employee's normal working hours are ${input.weeklyHours} hours per week, Monday to Friday, with an unpaid lunch break of one hour each day.

5. Salary
The Employee's salary is ${t["salary"]} per year, paid monthly in arrears by credit transfer.

6. Holiday Entitlement
The Employee is entitled to ${t["leave"]} in each holiday year. The holiday year runs from 1 January to 31 December.

7. Sickness Absence
The Employee must notify their manager of any sickness absence on the first day. Statutory sick pay is paid when the qualifying conditions are met.

8. Notice Period
After the first month of employment, either party may terminate the employment by giving ${t["notice"]} written notice. Nothing in this clause prevents the Company from terminating the employment without notice in the case of gross misconduct.

9. Confidentiality
The Employee shall not use or disclose any confidential information or trade secrets of the Company during or after the employment.

10. Data Protection
The Company processes the Employee's personal data in accordance with data protection law and its employee privacy notice.

11. Governing Law
This contract is governed by the law of ${t["law"]}.`;
}

/* ----------------------------------------------------------- the people --- */

export const EXPANSION_PEOPLE: ExpansionPerson[] = [
  {
    ref: "demo:aarav",
    name: "Aarav Mehta",
    jobTitle: "Senior Backend Engineer",
    countryCode: "IN",
    subdivisionCode: "IN-KA",
    startDate: "2023-07-10",
    weeklyHours: 45,
    template: indiaContract,
    terms: {
      city: "Bengaluru",
      salary: "INR 32,00,000",
      gratuity: "The Employee shall not be entitled to any gratuity.",
    },
    expected: { kind: "issue", ruleKey: "in.css-2020.gratuity", findingType: "needs_information" },
  },
  {
    ref: "demo:ananya",
    name: "Ananya Kapoor",
    jobTitle: "Product Manager",
    countryCode: "IN",
    subdivisionCode: "IN-MH",
    startDate: "2022-04-04",
    weeklyHours: 45,
    template: indiaContract,
    terms: {
      city: "Mumbai",
      salary: "INR 38,00,000",
      gratuity: "Gratuity shall be paid in accordance with the Code on Social Security, 2020.",
    },
    expected: { kind: "none" },
  },
  {
    ref: "demo:rohan",
    name: "Rohan Verma",
    jobTitle: "Customer Success Lead",
    countryCode: "IN",
    subdivisionCode: "IN-DL",
    startDate: "2024-09-16",
    weeklyHours: 45,
    template: indiaContract,
    terms: {
      city: "New Delhi",
      salary: "INR 18,00,000",
      gratuity: "Further benefits may be offered under Company policy from time to time.",
    },
    expected: { kind: "none" },
  },
  {
    ref: "demo:ethan",
    name: "Ethan Brooks",
    jobTitle: "Staff Engineer",
    countryCode: "US",
    subdivisionCode: "US-CA",
    startDate: "2023-06-05",
    weeklyHours: 40,
    template: usContract,
    terms: {
      city: "San Francisco",
      state: "California",
      salary: "USD 210,000",
      overtime:
        "The Employee's position is reviewed for overtime eligibility under applicable law, and any overtime due is paid at the rate the law requires.",
    },
    expected: {
      kind: "issue",
      ruleKey: "us-ca.bpc-16600.noncompete-void",
      findingType: "discrepancy",
    },
    draft: true,
  },
  {
    ref: "demo:olivia",
    name: "Olivia Bennett",
    jobTitle: "Sales Director",
    countryCode: "US",
    subdivisionCode: "US-NY",
    startDate: "2022-11-14",
    weeklyHours: 40,
    template: usContract,
    terms: {
      city: "New York",
      state: "New York",
      salary: "USD 185,000",
      overtime:
        "The Employee's position is reviewed for overtime eligibility under applicable law, and any overtime due is paid at the rate the law requires.",
    },
    expected: { kind: "none" },
  },
  {
    ref: "demo:noah",
    name: "Noah Carter",
    jobTitle: "Operations Analyst",
    countryCode: "US",
    subdivisionCode: "US-TX",
    startDate: "2024-02-12",
    weeklyHours: 40,
    template: usContract,
    terms: {
      city: "Austin",
      state: "Texas",
      salary: "USD 72,000",
      overtime:
        "The Employee is paid a salary and is not eligible for overtime pay for hours worked beyond the regular schedule.",
    },
    expected: {
      kind: "issue",
      ruleKey: "us.flsa.overtime-exemption",
      findingType: "needs_information",
    },
  },
  {
    ref: "demo:oliver",
    name: "Oliver Grant",
    jobTitle: "Marketing Manager",
    countryCode: "GB",
    subdivisionCode: "GB-ENG",
    startDate: "2024-03-04",
    weeklyHours: 37.5,
    template: ukContract,
    terms: {
      city: "London",
      salary: "GBP 58,000",
      leave: "twenty (20) days' paid annual leave, inclusive of public and bank holidays,",
      notice: "one month's",
      law: "England and Wales",
    },
    expected: { kind: "issue", ruleKey: "gb.wtr.annual-leave-minimum", findingType: "discrepancy" },
    draft: true,
  },
  {
    ref: "demo:amelia",
    name: "Amelia Foster",
    jobTitle: "Data Scientist",
    countryCode: "GB",
    subdivisionCode: "GB-SCT",
    startDate: "2025-01-13",
    weeklyHours: 37.5,
    template: ukContract,
    terms: {
      city: "Edinburgh",
      salary: "GBP 61,000",
      leave: "thirty (30) days' paid annual leave, inclusive of public holidays,",
      notice: "one month's",
      law: "Scotland",
    },
    expected: { kind: "none" },
  },
  {
    ref: "demo:george",
    name: "George Wilson",
    jobTitle: "Support Specialist",
    countryCode: "GB",
    subdivisionCode: "GB-NIR",
    startDate: "2025-05-19",
    weeklyHours: 37.5,
    template: ukContract,
    terms: {
      city: "Belfast",
      salary: "GBP 31,000",
      leave: "twenty-eight (28) days' paid annual leave, inclusive of public holidays,",
      notice: "three (3) days'",
      law: "Northern Ireland",
    },
    expected: { kind: "issue", ruleKey: "gb.era.minimum-notice", findingType: "discrepancy" },
  },
];

/* ------------------------------------------------------------ seeding --- */

interface SeedActor {
  id: string;
  name: string;
  role: "hr";
}

async function ensureEntity(
  organizationId: string,
  countryCode: "IN" | "US" | "GB",
): Promise<string> {
  const db = getDb();
  const name = ENTITIES[countryCode];
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM employment_entities WHERE organization_id = ? AND name = ?",
    [organizationId, name],
  );
  if (existing) return existing.id;

  const id = newId("ent");
  await db.run(
    `INSERT INTO employment_entities (id, organization_id, name, country_code, is_demo, created_at)
     VALUES (?, ?, ?, ?, 1, ?)`,
    [id, organizationId, name, countryCode, new Date().toISOString()],
  );
  return id;
}

/** True when every verified provision record of the three packs is stored. */
async function baselinesLoaded(): Promise<boolean> {
  const expected = ["IN", "US", "GB"].flatMap((code) =>
    (getPack(code)?.sources ?? []).flatMap((source) =>
      (source.baselines ?? []).map((baseline) => baseline.externalId),
    ),
  );
  if (expected.length === 0) return true;
  const row = await getDb().get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM regulatory_changes
     WHERE external_id IN (${expected.map(() => "?").join(", ")})`,
    expected,
  );
  return (row?.count ?? 0) === expected.length;
}

export async function seedJurisdictionExpansion(organizationId: string): Promise<void> {
  const db = getDb();
  await bootstrapJurisdictions();

  const hr = await db.get<{ id: string; name: string }>(
    "SELECT id, name FROM users WHERE organization_id = ? AND role = 'hr' ORDER BY created_at LIMIT 1",
    [organizationId],
  );
  if (!hr) {
    logger.warn("seed.expansion_skipped_no_hr_user", { organizationId });
    return;
  }
  const actor: SeedActor = { id: hr.id, name: hr.name, role: "hr" };

  // Provision records first, so contracts created below are assessed against
  // them as they are ingested. Live connectors are never called from a seed.
  if (!(await baselinesLoaded())) {
    const sourceIds = (
      await db.all<{ id: string }>(
        "SELECT id FROM regulatory_sources WHERE country_code IN ('IN', 'US', 'GB') AND is_active = 1",
      )
    ).map((row) => row.id);
    await runMonitoringCheck({
      sourceIds,
      triggeredBy: "jurisdiction-sync",
      silent: true,
      liveConnectors: false,
    });
  }

  for (const person of EXPANSION_PEOPLE) {
    const entityId = await ensureEntity(organizationId, person.countryCode);

    let employee = await db.get<{ id: string }>(
      "SELECT id FROM employees WHERE organization_id = ? AND external_ref = ?",
      [organizationId, person.ref],
    );
    if (!employee) {
      const id = await createEmployee({
        organizationId,
        name: person.name,
        jobTitle: person.jobTitle,
        countryCode: person.countryCode,
        subdivisionCode: person.subdivisionCode,
        entityId,
        employmentType: "permanent",
        startDate: person.startDate,
        externalRef: person.ref,
      });
      await db.run("UPDATE employees SET is_demo = 1 WHERE id = ?", [id]);
      employee = { id };
    }

    const contract = await db.get<{ id: string }>(
      "SELECT id FROM contracts WHERE employee_id = ? AND status != 'archived'",
      [employee.id],
    );
    if (contract) continue;

    const created = await createContractWithVersion({
      organizationId,
      userId: actor.id,
      employeeId: employee.id,
      title: `Employment contract — ${person.name}`,
      contractType: "Permanent — Full time",
      weeklyHours: person.weeklyHours,
      termMonths: null,
      governingLaw: person.terms["law"] ?? person.terms["state"] ?? "India",
      note: "Initial contract",
      text: person.template({
        employeeName: person.name,
        jobTitle: person.jobTitle,
        entityName: ENTITIES[person.countryCode],
        startDate: person.startDate,
        weeklyHours: person.weeklyHours,
        terms: person.terms,
      }),
    });
    await db.run("UPDATE contracts SET is_demo = 1 WHERE id = ?", [created.contractId]);
    await recordAudit({
      organizationId,
      userId: actor.id,
      actorLabel: actor.name,
      actorRole: ROLE_LABELS.hr,
      action: "Uploaded contract",
      entityType: "contract",
      entityId: created.contractId,
      summary: `${person.name} — Permanent — Full time`,
      metadata: {
        country: person.countryCode,
        subdivision: person.subdivisionCode,
        sections: created.ingest.sections.length,
      },
      toVersion: created.ingest.label,
    });
  }

  // Drafts for the two discrepancies the sample workflow walks through.
  for (const person of EXPANSION_PEOPLE.filter((p) => p.draft)) {
    if (person.expected.kind !== "issue") continue;
    const issue = await db.get<{ id: string; status: string; drafts: number }>(
      `SELECT i.id, i.status,
              (SELECT COUNT(*) FROM ai_drafts d WHERE d.compliance_issue_id = i.id) AS drafts
       FROM compliance_issues i
       JOIN employees e ON e.id = i.employee_id
       JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
       WHERE i.organization_id = ? AND e.external_ref = ? AND rc.rule_key = ?`,
      [organizationId, person.ref, person.expected.ruleKey],
    );
    if (!issue || issue.drafts > 0 || issue.status !== "detected") continue;
    try {
      await generateDraftForIssue(organizationId, issue.id, {
        userId: actor.id,
        label: actor.name,
        role: ROLE_LABELS.hr,
      });
    } catch (error) {
      logger.warn("seed.expansion_draft_failed", {
        employee: person.ref,
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  logger.info("seed.jurisdiction_expansion_ready", { organizationId });
}
