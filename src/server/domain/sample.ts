/**
 * Guided first run: one sample UK employee and one sample contract.
 *
 * A new organisation can see a real finding without entering any data. Nothing
 * here is staged: the employee is created by `createEmployee`, and the contract
 * is uploaded as a file through `createContractWithVersion` — the same call the
 * upload endpoint makes — so it is validated, stored encrypted, extracted,
 * segmented, classified, associated and assessed exactly like a customer's
 * own document. Whatever issues appear are produced by the verified UK rules.
 *
 * Both records carry `is_demo = 1`, the convention the seeded demo data uses,
 * and the employee's name says "(sample)" so it reads as sample data wherever
 * the name appears — lists, notifications, the audit log. The employee is keyed
 * by a fixed `external_ref`, which is unique per organisation, so a repeated
 * request finds the existing record instead of creating another.
 */
import { getDb } from "../db/driver";
import { AppError } from "../core/errors";
import { recordVerifiedProvisions } from "../compliance/monitor";
import type { RequestContext } from "../auth/context";
import { auditAs } from "./audit";
import { createContractWithVersion } from "./contracts";
import { createEmployee, eraseEmployeeRecords } from "./employees";

export const SAMPLE_EMPLOYEE_REF = "sample:first-run-uk";

const SAMPLE_EMPLOYEE = {
  name: "Alex Morgan (sample)",
  jobTitle: "Operations Coordinator",
  countryCode: "GB",
  subdivisionCode: "GB-ENG",
  employmentType: "permanent" as const,
  startDate: "2025-09-01",
};

const SAMPLE_FILENAME = "sample-uk-employment-contract.txt";

/**
 * The sample document. Two clauses fall short of statutory minimums the UK
 * rule pack checks: 20 days' leave including bank holidays on a five-day week
 * (Working Time Regulations 1998, regs 13 and 13A: 5.6 weeks, capped at 28
 * days), and three days' notice after the first month (Employment Rights Act
 * 1996, s.86: at least one week). Everything else is ordinary contract wording.
 */
export const SAMPLE_CONTRACT_TEXT = `SAMPLE CONTRACT OF EMPLOYMENT
This is an illustrative contract supplied with Kindred for evaluation. It does not relate to a real person.

1. Parties
This contract is made between the Company and Alex Morgan (the "Employee").

2. Job Title and Duties
The Employee is employed as Operations Coordinator and shall carry out the duties reasonably assigned to that position from the Company's Manchester office.

3. Start of Employment
The Employee's employment began on 1 September 2025, which is also the start of their period of continuous employment.

4. Hours of Work
The Employee's normal working hours are 37.5 hours per week, Monday to Friday, with an unpaid lunch break of one hour each day.

5. Salary
The Employee's salary is GBP 34,000 per year, paid monthly in arrears by credit transfer.

6. Holiday Entitlement
The Employee is entitled to 20 days of paid annual leave per holiday year, inclusive of bank and public holidays. The holiday year runs from 1 January to 31 December.

7. Sickness Absence
The Employee must notify their manager of any sickness absence on the first day. Statutory sick pay is paid when the qualifying conditions are met.

8. Notice Period
After the first month of employment, either party may terminate the employment by giving three days written notice. Nothing in this clause prevents the Company from terminating the employment without notice in the case of gross misconduct.

9. Confidentiality
The Employee shall not use or disclose any confidential information of the Company during or after the employment.

10. Governing Law
This contract is governed by the law of England and Wales.`;

export interface SampleRecords {
  employeeId: string;
  contractId: string;
  /** The issue to open first: the most severe discrepancy, if any was found. */
  issueId: string | null;
  issuesOpened: number;
}

export interface SampleResult extends SampleRecords {
  /** False when the sample already existed and nothing new was created. */
  created: boolean;
}

async function findSampleEmployee(organizationId: string) {
  return getDb().get<{ id: string; name: string }>(
    `SELECT id, name FROM employees
     WHERE organization_id = ? AND external_ref = ? AND is_demo = 1`,
    [organizationId, SAMPLE_EMPLOYEE_REF],
  );
}

/** The sample's records, or null when the organisation has none. */
export async function getSampleRecords(organizationId: string): Promise<SampleRecords | null> {
  const db = getDb();
  const employee = await findSampleEmployee(organizationId);
  if (!employee) return null;
  const contract = await db.get<{ id: string }>(
    `SELECT id FROM contracts
     WHERE organization_id = ? AND employee_id = ? AND status != 'archived'
     ORDER BY created_at LIMIT 1`,
    [organizationId, employee.id],
  );
  if (!contract) return null;

  const issues = await db.all<{ id: string }>(
    `SELECT id FROM compliance_issues
     WHERE organization_id = ? AND contract_id = ?
     ORDER BY CASE finding_type WHEN 'discrepancy' THEN 0 WHEN 'potential_issue' THEN 1 ELSE 2 END,
              CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              opened_at, id`,
    [organizationId, contract.id],
  );
  return {
    employeeId: employee.id,
    contractId: contract.id,
    issueId: issues[0]?.id ?? null,
    issuesOpened: issues.length,
  };
}

async function createSample(context: RequestContext): Promise<SampleResult> {
  context.require("employees:write");
  context.require("contracts:upload");
  const organizationId = context.organizationId;
  const db = getDb();

  const existing = await getSampleRecords(organizationId);
  if (existing) return { ...existing, created: false };

  // The verified UK provisions the contract is assessed against. A deployment
  // that has never run a monitoring check has none on file yet.
  await recordVerifiedProvisions(SAMPLE_EMPLOYEE.countryCode);

  let employee = await findSampleEmployee(organizationId);
  if (!employee) {
    const employeeId = await createEmployee({
      organizationId,
      ...SAMPLE_EMPLOYEE,
      entityId: null,
      externalRef: SAMPLE_EMPLOYEE_REF,
    });
    await db.run("UPDATE employees SET is_demo = 1 WHERE id = ?", [employeeId]);
    await auditAs(context, {
      action: "Added employee",
      entityType: "employee",
      entityId: employeeId,
      summary: `${SAMPLE_EMPLOYEE.name} — ${SAMPLE_EMPLOYEE.subdivisionCode}`,
      metadata: {
        country: SAMPLE_EMPLOYEE.countryCode,
        subdivision: SAMPLE_EMPLOYEE.subdivisionCode,
        employmentType: SAMPLE_EMPLOYEE.employmentType,
        sample: true,
      },
    });
    employee = { id: employeeId, name: SAMPLE_EMPLOYEE.name };
  }

  // A file, not pasted text, so the upload takes the full validate → store
  // encrypted → extract route.
  const result = await createContractWithVersion({
    organizationId,
    userId: context.user.id,
    employeeId: employee.id,
    title: "Sample employment contract — Alex Morgan",
    contractType: "Permanent — Full time",
    weeklyHours: 37.5,
    termMonths: null,
    governingLaw: "England and Wales",
    note: "Sample contract for the guided first run",
    file: { filename: SAMPLE_FILENAME, bytes: new TextEncoder().encode(SAMPLE_CONTRACT_TEXT) },
  });
  await db.run("UPDATE contracts SET is_demo = 1 WHERE id = ?", [result.contractId]);

  await auditAs(context, {
    action: "Uploaded contract",
    entityType: "contract",
    entityId: result.contractId,
    summary: "Sample employment contract — Alex Morgan",
    metadata: {
      sections: result.ingest.sections.length,
      extraction: result.ingest.extractionMethod,
      issuesCreated: result.ingest.issuesCreated,
      sample: true,
    },
    toVersion: result.ingest.label,
  });

  const records = await getSampleRecords(organizationId);
  if (!records) throw new AppError("internal", "The sample contract could not be read back.");
  return { ...records, created: true };
}

// Two quick clicks arrive as two requests. Within a process they share one
// run; across processes the unique external_ref index stops a second employee.
const inFlight = new Map<string, Promise<SampleResult>>();

/** Creates the sample employee and contract once; later calls return them. */
export function createSampleContract(context: RequestContext): Promise<SampleResult> {
  const running = inFlight.get(context.organizationId);
  if (running) return running.then((result) => ({ ...result, created: false }));
  const run = createSample(context).finally(() => inFlight.delete(context.organizationId));
  inFlight.set(context.organizationId, run);
  return run;
}

/**
 * Removes the sample employee with its contract, stored file, issues, drafts,
 * reviews and notifications. Only the record created by the guided first run
 * is touched — matched by its reference and sample flag — never real staff.
 */
export async function removeSampleData(
  context: RequestContext,
): Promise<{ removed: boolean; contractsDeleted: number; filesDeleted: number }> {
  context.require("employees:write");
  const employee = await findSampleEmployee(context.organizationId);
  if (!employee) return { removed: false, contractsDeleted: 0, filesDeleted: 0 };
  const result = await eraseEmployeeRecords(context, employee, {
    action: "Removed sample data",
    reason: "Guided first run sample removed",
  });
  return { removed: true, ...result };
}
