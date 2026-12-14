/**
 * Demonstration organisation.
 *
 * Everything below is created by calling the product's own code paths: contracts
 * go through the document pipeline, regulatory changes arrive through the
 * monitor, issues come from the applicability engine, drafts from the AI layer
 * and approvals from the review workflow. Nothing is written straight into a
 * results table, so what the demo shows is what the system actually did.
 *
 * Every record carries `is_demo = 1`, and the organisation is flagged as demo,
 * so sample data is always distinguishable from a customer's own.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { hashPassword } from "../auth/password";
import { defaultPreferences } from "../notifications/dispatcher";
import { bootstrapJurisdictions, runMonitoringCheck } from "../compliance/monitor";
import { createContractWithVersion } from "../domain/contracts";
import { generateDraftForIssue } from "../ai/service";
import { openReview, submitReview } from "../domain/reviews";
import { recordAudit } from "../domain/audit";
import { can, type Permission } from "@/shared/permissions";
import { ROLE_LABELS, type Role } from "@/shared/types";
import type { RequestContext } from "../auth/context";
import { forbidden, notFound } from "../core/errors";
import {
  dutchContract,
  frenchContract,
  genericContract,
  germanContract,
  irishContract,
  spanishContract,
} from "./contracts";
import { seedJurisdictionExpansion } from "./expansion";

export const DEMO_ORGANIZATION_SLUG = "northbeam-group";
export const DEMO_PASSWORD = "KindredDemo1!";

interface DemoUser {
  key: string;
  name: string;
  email: string;
  role: Role;
}

const DEMO_USERS: DemoUser[] = [
  { key: "priya", name: "Priya Raman", email: "priya@northbeam.example", role: "owner" },
  { key: "julia", name: "Julia Fenn", email: "julia@northbeam.example", role: "legal" },
  { key: "anneke", name: "Anneke de Vries", email: "anneke@northbeam.example", role: "hr" },
  { key: "tomas", name: "Tomás Neves", email: "tomas@northbeam.example", role: "reviewer" },
  { key: "marcus", name: "Marcus Bell", email: "marcus@northbeam.example", role: "viewer" },
];

interface DemoEntity {
  key: string;
  name: string;
  countryCode: string;
}

const DEMO_ENTITIES: DemoEntity[] = [
  { key: "de", name: "Northbeam GmbH", countryCode: "DE" },
  { key: "es", name: "Northbeam Iberia SL", countryCode: "ES" },
  { key: "nl", name: "Northbeam BV", countryCode: "NL" },
  { key: "ie", name: "Northbeam Ireland Ltd", countryCode: "IE" },
  { key: "fr", name: "Northbeam France SAS", countryCode: "FR" },
  { key: "se", name: "Northbeam Nordics AB", countryCode: "SE" },
  { key: "pt", name: "Northbeam Portugal Lda", countryCode: "PT" },
];

interface DemoPerson {
  key: string;
  name: string;
  jobTitle: string;
  countryCode: string;
  entityKey: string;
  employmentType: "permanent" | "fixed_term" | "part_time" | "contractor";
  contractType: string;
  weeklyHours: number;
  termMonths: number | null;
  annualSalary: string;
  noticePeriod: string;
  startDate: string;
  governingLaw: string;
}

const DEMO_PEOPLE: DemoPerson[] = [
  {
    key: "lena",
    name: "Lena Hoffmann",
    jobTitle: "Product Designer",
    countryCode: "DE",
    entityKey: "de",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 78,000",
    noticePeriod: "three months' notice",
    startDate: "11 January 2024",
    governingLaw: "Germany",
  },
  {
    key: "jonas",
    name: "Jonas Weber",
    jobTitle: "Senior Engineer",
    countryCode: "DE",
    entityKey: "de",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 92,000",
    noticePeriod: "three months' notice",
    startDate: "20 June 2024",
    governingLaw: "Germany",
  },
  {
    key: "katrin",
    name: "Katrin Falk",
    jobTitle: "Talent Partner",
    countryCode: "DE",
    entityKey: "de",
    employmentType: "part_time",
    contractType: "Permanent — Part time",
    weeklyHours: 32,
    termMonths: null,
    annualSalary: "EUR 61,000",
    noticePeriod: "one month's notice",
    startDate: "3 March 2025",
    governingLaw: "Germany",
  },
  {
    key: "marta",
    name: "Marta Ruiz",
    jobTitle: "Account Executive",
    countryCode: "ES",
    entityKey: "es",
    employmentType: "permanent",
    contractType: "Permanent — Remote",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 54,000",
    noticePeriod: "fifteen (15) days'",
    startDate: "4 April 2025",
    governingLaw: "Spain",
  },
  {
    key: "diego",
    name: "Diego Serrano",
    jobTitle: "Support Engineer",
    countryCode: "ES",
    entityKey: "es",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 46,000",
    noticePeriod: "fifteen (15) days'",
    startDate: "18 September 2023",
    governingLaw: "Spain",
  },
  {
    key: "sanne",
    name: "Sanne Bakker",
    jobTitle: "Data Analyst",
    countryCode: "NL",
    entityKey: "nl",
    employmentType: "fixed_term",
    contractType: "Fixed term — 12 months",
    weeklyHours: 40,
    termMonths: 12,
    annualSalary: "EUR 58,000",
    noticePeriod: "one month's",
    startDate: "12 November 2025",
    governingLaw: "Netherlands",
  },
  {
    key: "willem",
    name: "Willem de Groot",
    jobTitle: "Engineering Lead",
    countryCode: "NL",
    entityKey: "nl",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 95,000",
    noticePeriod: "one month's",
    startDate: "9 May 2022",
    governingLaw: "Netherlands",
  },
  {
    key: "cormac",
    name: "Cormac Doyle",
    jobTitle: "Support Lead",
    countryCode: "IE",
    entityKey: "ie",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 39,
    termMonths: null,
    annualSalary: "EUR 62,000",
    noticePeriod: "one month's",
    startDate: "3 March 2023",
    governingLaw: "Ireland",
  },
  {
    key: "aoife",
    name: "Aoife Byrne",
    jobTitle: "Finance Analyst",
    countryCode: "IE",
    entityKey: "ie",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 39,
    termMonths: null,
    annualSalary: "EUR 55,000",
    noticePeriod: "one month's",
    startDate: "7 October 2024",
    governingLaw: "Ireland",
  },
  {
    key: "amelie",
    name: "Amélie Laurent",
    jobTitle: "Finance Manager",
    countryCode: "FR",
    entityKey: "fr",
    employmentType: "permanent",
    contractType: "CDI — Full time",
    weeklyHours: 35,
    termMonths: null,
    annualSalary: "EUR 72,000",
    noticePeriod: "trois (3) mois",
    startDate: "9 septembre 2024",
    governingLaw: "France",
  },
  {
    key: "oskar",
    name: "Oskar Lind",
    jobTitle: "Engineering Manager",
    countryCode: "SE",
    entityKey: "se",
    employmentType: "permanent",
    contractType: "Permanent — Full time",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "SEK 780,000",
    noticePeriod: "three months'",
    startDate: "2 April 2026",
    governingLaw: "Sweden",
  },
  {
    key: "beatriz",
    name: "Beatriz Alves",
    jobTitle: "Customer Researcher",
    countryCode: "PT",
    entityKey: "pt",
    employmentType: "permanent",
    contractType: "Permanent — Remote",
    weeklyHours: 40,
    termMonths: null,
    annualSalary: "EUR 44,000",
    noticePeriod: "sixty (60) days'",
    startDate: "15 April 2026",
    governingLaw: "Portugal",
  },
];

function contractText(person: DemoPerson, entityName: string): string {
  const base = {
    employeeName: person.name,
    jobTitle: person.jobTitle,
    entityName,
    startDate: person.startDate,
    weeklyHours: person.weeklyHours,
    annualSalary: person.annualSalary,
    noticePeriod: person.noticePeriod,
  };

  switch (person.countryCode) {
    case "DE":
      return germanContract(base);
    case "ES":
      return spanishContract(base);
    case "NL":
      return dutchContract({ ...base, termMonths: person.termMonths ?? 12 });
    case "IE":
      return irishContract(base);
    case "FR":
      return frenchContract(base);
    case "SE":
      return genericContract({ ...base, country: "Sweden", city: "Stockholm", leaveDays: 25 });
    default:
      return genericContract({ ...base, country: "Portugal", city: "Lisbon", leaveDays: 22 });
  }
}

/** A request context for the seeding actor, with the same permission checks. */
function seedContext(
  organizationId: string,
  user: { id: string; name: string; email: string; role: Role },
): RequestContext {
  return {
    user: { id: user.id, organizationId, name: user.name, email: user.email, role: user.role },
    organizationId,
    sessionId: "seed",
    role: user.role,
    can: (permission: Permission) => can(user.role, permission),
    require: (permission: Permission) => {
      if (!can(user.role, permission))
        throw forbidden(`Seed actor ${user.role} lacks ${permission}`);
    },
    assertOwned: (row, what) => {
      if (!row || row.organization_id !== organizationId) throw notFound(what);
      return row;
    },
  };
}

export async function demoOrganizationExists(): Promise<boolean> {
  return Boolean(
    await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
      DEMO_ORGANIZATION_SLUG,
    ]),
  );
}

export async function seedDemoOrganization(): Promise<void> {
  const db = getDb();
  const existing = await db.get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [
    DEMO_ORGANIZATION_SLUG,
  ]);
  if (existing) {
    // Databases seeded before India/US/UK support get the additions, and only
    // those: the expansion is idempotent and leaves existing records alone.
    await seedJurisdictionExpansion(existing.id);
    return;
  }

  await bootstrapJurisdictions();

  const organizationId = newId("org");
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO organizations (id, name, slug, headquarters, plan, is_demo, created_at, updated_at)
     VALUES (?, 'Northbeam Group', ?, 'Amsterdam, Netherlands', 'enterprise', 1, ?, ?)`,
    [organizationId, DEMO_ORGANIZATION_SLUG, now, now],
  );

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const userIds = new Map<string, string>();
  for (const user of DEMO_USERS) {
    const id = newId("usr");
    userIds.set(user.key, id);
    await db.run(
      `INSERT INTO users (id, organization_id, name, email, role, password_hash, status, last_active_at, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, ?)`,
      [id, organizationId, user.name, user.email, user.role, passwordHash, now, now, now],
    );
    await defaultPreferences(organizationId, id);
  }

  const entityIds = new Map<string, string>();
  for (const entity of DEMO_ENTITIES) {
    const id = newId("ent");
    entityIds.set(entity.key, id);
    await db.run(
      `INSERT INTO employment_entities (id, organization_id, name, country_code, is_demo, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [id, organizationId, entity.name, entity.countryCode, now],
    );
  }

  const hrUserId = userIds.get("anneke") ?? "";
  const legalUser = DEMO_USERS.find((u) => u.key === "julia");
  const hrUser = DEMO_USERS.find((u) => u.key === "anneke");

  const employeeIds = new Map<string, string>();
  for (const person of DEMO_PEOPLE) {
    const id = newId("emp");
    employeeIds.set(person.key, id);
    await db.run(
      `INSERT INTO employees
         (id, organization_id, entity_id, name, job_title, country_code, employment_type, status, start_date,
          is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 1, ?, ?)`,
      [
        id,
        organizationId,
        entityIds.get(person.entityKey) ?? null,
        person.name,
        person.jobTitle,
        person.countryCode,
        person.employmentType,
        person.startDate,
        now,
        now,
      ],
    );
  }

  // Contracts go through the real upload pipeline: extraction, clause
  // segmentation, classification and association with the employee's country.
  //
  // Beatriz is deliberately left without one: the upload page's employee
  // picker only lists people who don't have a contract yet, so if every
  // seeded employee were contracted that picker — and the whole upload
  // workflow it demonstrates — would always be empty out of the box.
  const contractIds = new Map<string, string>();
  for (const person of DEMO_PEOPLE) {
    if (person.key === "beatriz") continue;

    const entityName =
      DEMO_ENTITIES.find((e) => e.key === person.entityKey)?.name ?? "Northbeam Group";
    const employeeId = employeeIds.get(person.key);
    if (!employeeId) continue;

    const created = await createContractWithVersion({
      organizationId,
      userId: hrUserId,
      employeeId,
      title: `Employment contract — ${person.name}`,
      contractType: person.contractType,
      weeklyHours: person.weeklyHours,
      termMonths: person.termMonths,
      governingLaw: person.governingLaw,
      note: "Initial contract",
      text: contractText(person, entityName),
    });
    contractIds.set(person.key, created.contractId);

    await db.run("UPDATE contracts SET is_demo = 1 WHERE id = ?", [created.contractId]);
    await recordAudit({
      organizationId,
      userId: hrUserId,
      actorLabel: hrUser?.name ?? "HR",
      actorRole: ROLE_LABELS.hr,
      action: "Uploaded contract",
      entityType: "contract",
      entityId: created.contractId,
      summary: `${person.name} — ${person.contractType}`,
      metadata: { country: person.countryCode, sections: created.ingest.sections.length },
      toVersion: created.ingest.label,
    });
  }

  // Monitoring: everything published before today is already known. The most
  // recent publication is deliberately left undiscovered so the first
  // monitoring check in a demo finds something genuinely new.
  const today = new Date().toISOString().slice(0, 10);
  await runMonitoringCheck({
    triggeredBy: "initial-sync",
    publishedBefore: today,
    silent: false,
    // A seed never calls live sources or claims anything about them.
    liveConnectors: false,
  });

  await advanceDemoWorkflow(organizationId, {
    legal: legalUser ? { ...legalUser, id: userIds.get("julia") ?? "" } : undefined,
    hr: hrUser ? { ...hrUser, id: hrUserId } : undefined,
  });

  await seedJurisdictionExpansion(organizationId);

  logger.info("seed.demo_organization_ready", { organizationId });
}

interface WorkflowActors {
  legal?: (DemoUser & { id: string }) | undefined;
  hr?: (DemoUser & { id: string }) | undefined;
}

/**
 * Walks a handful of issues through the review workflow so the demo opens on a
 * queue that has real history behind it rather than a uniform list of untouched
 * rows: one approved with a published version, one in review, several drafted,
 * and some still waiting for a first analysis.
 */
async function advanceDemoWorkflow(organizationId: string, actors: WorkflowActors): Promise<void> {
  const db = getDb();
  if (!actors.legal || !actors.hr) return;

  const legalContext = seedContext(organizationId, actors.legal);
  const hrContext = seedContext(organizationId, actors.hr);

  const issues = await db.all<{ id: string; employee_name: string; rule_key: string | null }>(
    `SELECT i.id, e.name AS employee_name, rc.rule_key
     FROM compliance_issues i
     JOIN employees e ON e.id = i.employee_id
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.organization_id = ?`,
    [organizationId],
  );

  const find = (employee: string, ruleKey: string) =>
    issues.find((issue) => issue.employee_name === employee && issue.rule_key === ruleKey);

  const analysisActor = {
    userId: actors.hr.id,
    label: actors.hr.name,
    role: ROLE_LABELS[actors.hr.role],
  };

  // Ireland — Cormac: analysed, reviewed and approved. This is the completed
  // path, and it is the one that produced version 2 of his contract.
  const cormac = find("Cormac Doyle", "ie.sick-leave.statutory-days");
  if (cormac) {
    await generateDraftForIssue(organizationId, cormac.id, analysisActor);
    await openReview(legalContext, cormac.id);
    await submitReview(legalContext, {
      issueId: cormac.id,
      decision: "approved",
      comment: "Statutory floor confirmed against the commencement order. Catch-all wording kept.",
    });
  }

  // Ireland — Aoife: drafted, waiting for a legal decision.
  const aoife = find("Aoife Byrne", "ie.sick-leave.statutory-days");
  if (aoife) await generateDraftForIssue(organizationId, aoife.id, analysisActor);

  // Spain — Marta: drafted and actively in review.
  const marta = find("Marta Ruiz", "es.trabajo-distancia.allowance");
  if (marta) {
    await generateDraftForIssue(organizationId, marta.id, analysisActor);
    await openReview(hrContext, marta.id);
  }

  // Germany — Lena: drafted. Jonas and Katrin stay at "detected" so the queue
  // shows work that has not been started.
  const lena = find("Lena Hoffmann", "de.arbzg.time-recording");
  if (lena) await generateDraftForIssue(organizationId, lena.id, analysisActor);

  // Netherlands — Sanne: drafted, high confidence, awaiting review.
  const sanne = find("Sanne Bakker", "nl.bw7-652.probation-limit");
  if (sanne) await generateDraftForIssue(organizationId, sanne.id, analysisActor);
}
