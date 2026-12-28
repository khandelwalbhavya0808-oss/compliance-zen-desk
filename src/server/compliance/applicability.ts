/**
 * Applicability engine.
 *
 * Given a stored regulatory change, works out which contracts it actually
 * reaches and opens a compliance issue for each real gap. The chain the product
 * is built around runs here:
 *
 *   change → rule → applicable contracts → candidate clause → finding → issue
 *
 * A contract in the right country is not enough: the rule's own predicate
 * decides (fixed term under two years, remote worker, head-count threshold),
 * and a clause that already satisfies the obligation produces no issue at all.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { notify } from "../notifications/dispatcher";
import { recordAudit } from "../domain/audit";
import { SYSTEM_ACTOR } from "../auth/context";
import { getRule } from "./registry";
import {
  readDaysPerWeek,
  ruleCovers,
  type ClauseInput,
  type ContractContext,
  type Finding,
} from "./rules";
import { requiresSubdivision, type FindingType } from "@/shared/jurisdictions";
import type { ClauseCategory } from "@/shared/types";

interface ChangeRow {
  id: string;
  country_code: string;
  rule_key: string | null;
  title: string;
  topic: string;
  severity: string;
  effective_date: string;
  effective_date_known: number;
  change_kind: string;
  verification_status: string;
  subdivision_scope: string | null;
  provision: string | null;
}

/**
 * Only verified provision records may open issues, plus the original
 * demonstration feed, whose records are labelled illustrative throughout.
 * Anything merely retrieved from an API is shown but never acted on alone.
 */
const ACTIONABLE_VERIFICATION = new Set(["verified", "illustrative"]);

function parseScope(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : null;
  } catch {
    return null;
  }
}

interface CandidateRow {
  contract_id: string;
  organization_id: string;
  employee_id: string;
  employee_name: string;
  job_title: string;
  employment_type: string;
  subdivision_code: string | null;
  contract_type: string;
  term_months: number | null;
  weekly_hours: number | null;
  start_date: string | null;
  entity_name: string | null;
  current_version_id: string | null;
}

interface SectionRow {
  id: string;
  category: string;
  heading: string;
  body: string;
}

export interface AssessmentResult {
  contractsScanned: number;
  issuesCreated: number;
  issueIds: string[];
}

async function headcount(organizationId: string, countryCode?: string): Promise<number> {
  const row = countryCode
    ? await getDb().get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM employees WHERE organization_id = ? AND status = 'active' AND country_code = ?",
        [organizationId, countryCode],
      )
    : await getDb().get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM employees WHERE organization_id = ? AND status = 'active'",
        [organizationId],
      );
  return row?.count ?? 0;
}

async function versionText(versionId: string): Promise<string> {
  const row = await getDb().get<{ extracted_text: string }>(
    "SELECT extracted_text FROM contract_versions WHERE id = ?",
    [versionId],
  );
  return row?.extracted_text ?? "";
}

/**
 * Candidate clauses for a rule, ordered by how likely they are to be the one it
 * is about: the rule's first category before its second, and within a category
 * the order they appear in the contract. Every candidate is evaluated — a
 * holiday clause and a sick-leave clause are both "leave", and only one of them
 * is the one a sick-pay regulation reaches.
 */
/**
 * How decisive a finding is. When several clauses answer the same rule, the most
 * decisive one is reported: a clause the rule could not read ("information
 * needed") must not hide a clear breach in a later clause.
 */
const FINDING_STRENGTH: Record<FindingType, number> = {
  discrepancy: 3,
  potential_issue: 2,
  needs_information: 1,
};
const strength = (finding: Finding) => FINDING_STRENGTH[finding.findingType ?? "discrepancy"];

async function candidateClauses(
  versionId: string,
  categories: ClauseCategory[],
): Promise<SectionRow[]> {
  const sections = await getDb().all<SectionRow>(
    "SELECT id, category, heading, body FROM contract_sections WHERE contract_version_id = ? ORDER BY ordinal",
    [versionId],
  );
  return categories.flatMap((category) =>
    sections.filter((section) => section.category === category),
  );
}

export async function assessChange(changeId: string): Promise<AssessmentResult> {
  const db = getDb();
  const change = await db.get<ChangeRow>(
    `SELECT id, country_code, rule_key, title, topic, severity, effective_date, effective_date_known,
            change_kind, verification_status, subdivision_scope, provision
     FROM regulatory_changes WHERE id = ?`,
    [changeId],
  );
  if (!change) return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };

  // Records retrieved from an API carry no rule: they are shown, not assessed.
  if (!change.rule_key) return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };
  const rule = getRule(change.rule_key);
  if (!rule) {
    logger.warn("applicability.no_rule_for_change", {
      changeId,
      ruleKey: change.rule_key,
    });
    return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };
  }
  if (!ACTIONABLE_VERIFICATION.has(change.verification_status)) {
    return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };
  }
  const scope = parseScope(change.subdivision_scope);

  const candidates = await db.all<CandidateRow>(
    `SELECT c.id AS contract_id, c.organization_id, c.employee_id, c.contract_type, c.term_months,
            c.weekly_hours, c.current_version_id,
            e.name AS employee_name, e.job_title, e.employment_type, e.start_date, e.subdivision_code,
            ent.name AS entity_name
     FROM contracts c
     JOIN employees e ON e.id = c.employee_id
     LEFT JOIN employment_entities ent ON ent.id = c.entity_id
     WHERE c.country_code = ? AND c.status = 'active' AND e.status = 'active' AND c.current_version_id IS NOT NULL`,
    [change.country_code],
  );

  const headcountCache = new Map<string, number>();
  const countryHeadcountCache = new Map<string, number>();
  const issueIds: string[] = [];
  const affectedByOrg = new Map<string, { count: number; employees: string[] }>();
  const now = new Date().toISOString();

  for (const candidate of candidates) {
    if (!candidate.current_version_id) continue;

    // Jurisdiction first: a contract outside the provision's scope, or whose
    // subdivision is unknown in a country that needs one, is never assessed —
    // it is reported as not assessed rather than quietly passed.
    const subdivision = candidate.subdivision_code;
    if (requiresSubdivision(change.country_code) && !subdivision) continue;
    if (scope && (!subdivision || !scope.includes(subdivision))) continue;
    if (!ruleCovers(rule.jurisdictions, change.country_code, subdivision)) continue;

    if (!headcountCache.has(candidate.organization_id)) {
      headcountCache.set(candidate.organization_id, await headcount(candidate.organization_id));
      countryHeadcountCache.set(
        candidate.organization_id,
        await headcount(candidate.organization_id, change.country_code),
      );
    }

    const context: ContractContext = {
      contractId: candidate.contract_id,
      employeeId: candidate.employee_id,
      employeeName: candidate.employee_name,
      jobTitle: candidate.job_title,
      countryCode: change.country_code,
      subdivisionCode: subdivision,
      entityName: candidate.entity_name ?? "—",
      employmentType: candidate.employment_type,
      contractType: candidate.contract_type,
      termMonths: candidate.term_months,
      weeklyHours: candidate.weekly_hours,
      startDate: candidate.start_date,
      organizationHeadcount: headcountCache.get(candidate.organization_id) ?? 0,
      countryHeadcount: countryHeadcountCache.get(candidate.organization_id) ?? 0,
      daysPerWeek: readDaysPerWeek(await versionText(candidate.current_version_id)),
    };

    if (!rule.appliesTo(context)) continue;
    if (rule.contractImpact === "process_only") continue;

    let section: SectionRow | undefined;
    let clause: ClauseInput | undefined;
    let finding: ReturnType<typeof rule.evaluate> = null;

    for (const candidateSection of await candidateClauses(
      candidate.current_version_id,
      rule.clauseCategories,
    )) {
      const candidateClause: ClauseInput = {
        id: candidateSection.id,
        category: candidateSection.category as ClauseCategory,
        heading: candidateSection.heading,
        body: candidateSection.body,
      };
      const candidateFinding = rule.evaluate(candidateClause, context);
      if (!candidateFinding) continue;
      // Earlier clauses win ties; a later clause replaces one only with a stronger finding.
      if (!finding || strength(candidateFinding) > strength(finding)) {
        section = candidateSection;
        clause = candidateClause;
        finding = candidateFinding;
      }
      if (strength(finding) === FINDING_STRENGTH.discrepancy) break;
    }

    if (!section || !clause || !finding) continue;

    const issueId = newId("iss");
    const inserted = await db.run(
      `INSERT INTO compliance_issues
         (id, organization_id, regulatory_change_id, contract_id, contract_version_id, employee_id, section_id,
          clause_category, affected_clause, explanation, severity, status, finding_type, missing_information,
          jurisdiction_code, legal_citation, opened_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'detected', ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
      [
        issueId,
        candidate.organization_id,
        change.id,
        candidate.contract_id,
        candidate.current_version_id,
        candidate.employee_id,
        section.id,
        section.category,
        finding.affectedText,
        finding.explanation,
        change.severity,
        finding.findingType ?? "discrepancy",
        JSON.stringify(finding.missingInformation ?? []),
        subdivision ?? change.country_code,
        change.provision,
        now,
        now,
        now,
      ],
    );

    if (inserted.changes === 0) continue;

    issueIds.push(issueId);
    const bucket = affectedByOrg.get(candidate.organization_id) ?? { count: 0, employees: [] };
    bucket.count += 1;
    if (bucket.employees.length < 5) bucket.employees.push(candidate.employee_name);
    affectedByOrg.set(candidate.organization_id, bucket);

    await recordAudit({
      organizationId: candidate.organization_id,
      actorLabel: SYSTEM_ACTOR.label,
      actorRole: SYSTEM_ACTOR.role,
      action: "Opened compliance issue",
      entityType: "compliance_issue",
      entityId: issueId,
      summary: `${change.topic} — ${clause.heading}`,
      metadata: {
        contractId: candidate.contract_id,
        clauseCategory: section.category,
        ruleKey: rule.key,
        findingType: finding.findingType ?? "discrepancy",
        jurisdiction: subdivision ?? change.country_code,
      },
      reason: change.title,
    });
  }

  for (const [organizationId, bucket] of affectedByOrg) {
    await notify({
      organizationId,
      type: "contract_affected",
      title: `${bucket.count} contract${bucket.count === 1 ? "" : "s"} affected — ${change.topic}`,
      body: `${change.title}${
        change.change_kind === "baseline"
          ? " is in force"
          : change.effective_date_known === 1
            ? ` takes effect on ${change.effective_date}`
            : ""
      }. ${bucket.count} contract${bucket.count === 1 ? "" : "s"} in ${change.country_code} need a decision.`,
      entityType: "regulatory_change",
      entityId: change.id,
      link: `/app/changes/${change.id}`,
    });
  }

  return { contractsScanned: candidates.length, issuesCreated: issueIds.length, issueIds };
}

/**
 * Re-runs every change for one contract. Called after an upload or a new
 * version, so a contract that arrives after a regulation is caught immediately
 * rather than waiting for the next source check.
 */
export async function assessContract(contractId: string): Promise<AssessmentResult> {
  const contract = await getDb().get<{ country_code: string }>(
    "SELECT country_code FROM contracts WHERE id = ?",
    [contractId],
  );
  if (!contract) return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };

  const changes = await getDb().all<{ id: string }>(
    "SELECT id FROM regulatory_changes WHERE country_code = ? ORDER BY publication_date",
    [contract.country_code],
  );

  const result: AssessmentResult = { contractsScanned: 1, issuesCreated: 0, issueIds: [] };
  for (const change of changes) {
    const outcome = await assessChange(change.id);
    result.issuesCreated += outcome.issuesCreated;
    result.issueIds.push(...outcome.issueIds);
  }
  return result;
}
