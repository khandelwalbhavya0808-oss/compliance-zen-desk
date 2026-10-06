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
import type { ClauseInput, ContractContext } from "./rules";
import type { ClauseCategory } from "@/shared/types";

interface ChangeRow {
  id: string;
  country_code: string;
  rule_key: string | null;
  title: string;
  topic: string;
  severity: string;
  effective_date: string;
}

interface CandidateRow {
  contract_id: string;
  organization_id: string;
  employee_id: string;
  employee_name: string;
  job_title: string;
  employment_type: string;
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

function headcount(organizationId: string): number {
  const row = getDb().get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM employees WHERE organization_id = ? AND status = 'active'",
    [organizationId],
  );
  return row?.count ?? 0;
}

/**
 * Candidate clauses for a rule, ordered by how likely they are to be the one it
 * is about: the rule's first category before its second, and within a category
 * the order they appear in the contract. Every candidate is evaluated — a
 * holiday clause and a sick-leave clause are both "leave", and only one of them
 * is the one a sick-pay regulation reaches.
 */
function candidateClauses(versionId: string, categories: ClauseCategory[]): SectionRow[] {
  const sections = getDb().all<SectionRow>(
    "SELECT id, category, heading, body FROM contract_sections WHERE contract_version_id = ? ORDER BY ordinal",
    [versionId],
  );
  return categories.flatMap((category) =>
    sections.filter((section) => section.category === category),
  );
}

export async function assessChange(changeId: string): Promise<AssessmentResult> {
  const db = getDb();
  const change = db.get<ChangeRow>(
    "SELECT id, country_code, rule_key, title, topic, severity, effective_date FROM regulatory_changes WHERE id = ?",
    [changeId],
  );
  if (!change) return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };

  const rule = change.rule_key ? getRule(change.rule_key) : undefined;
  if (!rule) {
    logger.warn("applicability.no_rule_for_change", {
      changeId,
      ruleKey: change.rule_key ?? "none",
    });
    return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };
  }

  const candidates = db.all<CandidateRow>(
    `SELECT c.id AS contract_id, c.organization_id, c.employee_id, c.contract_type, c.term_months,
            c.weekly_hours, c.current_version_id,
            e.name AS employee_name, e.job_title, e.employment_type, e.start_date,
            ent.name AS entity_name
     FROM contracts c
     JOIN employees e ON e.id = c.employee_id
     LEFT JOIN employment_entities ent ON ent.id = c.entity_id
     WHERE c.country_code = ? AND c.status = 'active' AND e.status = 'active' AND c.current_version_id IS NOT NULL`,
    [change.country_code],
  );

  const headcountCache = new Map<string, number>();
  const issueIds: string[] = [];
  const affectedByOrg = new Map<string, { count: number; employees: string[] }>();
  const now = new Date().toISOString();

  for (const candidate of candidates) {
    if (!candidate.current_version_id) continue;

    if (!headcountCache.has(candidate.organization_id)) {
      headcountCache.set(candidate.organization_id, headcount(candidate.organization_id));
    }

    const context: ContractContext = {
      contractId: candidate.contract_id,
      employeeId: candidate.employee_id,
      employeeName: candidate.employee_name,
      jobTitle: candidate.job_title,
      countryCode: change.country_code,
      entityName: candidate.entity_name ?? "—",
      employmentType: candidate.employment_type,
      contractType: candidate.contract_type,
      termMonths: candidate.term_months,
      weeklyHours: candidate.weekly_hours,
      startDate: candidate.start_date,
      organizationHeadcount: headcountCache.get(candidate.organization_id) ?? 0,
    };

    if (!rule.appliesTo(context)) continue;
    if (rule.contractImpact === "process_only") continue;

    let section: SectionRow | undefined;
    let clause: ClauseInput | undefined;
    let finding: ReturnType<typeof rule.evaluate> = null;

    for (const candidateSection of candidateClauses(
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
      if (candidateFinding) {
        section = candidateSection;
        clause = candidateClause;
        finding = candidateFinding;
        break;
      }
    }

    if (!section || !clause || !finding) continue;

    const issueId = newId("iss");
    const inserted = db.run(
      `INSERT OR IGNORE INTO compliance_issues
         (id, organization_id, regulatory_change_id, contract_id, contract_version_id, employee_id, section_id,
          clause_category, affected_clause, explanation, severity, status, opened_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'detected', ?, ?, ?)`,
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

    recordAudit({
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
      },
      reason: change.title,
    });
  }

  for (const [organizationId, bucket] of affectedByOrg) {
    await notify({
      organizationId,
      type: "contract_affected",
      title: `${bucket.count} contract${bucket.count === 1 ? "" : "s"} affected — ${change.topic}`,
      body: `${change.title} takes effect on ${change.effective_date}. ${bucket.count} contract${
        bucket.count === 1 ? "" : "s"
      } in ${change.country_code} need a decision.`,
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
  const contract = getDb().get<{ country_code: string }>(
    "SELECT country_code FROM contracts WHERE id = ?",
    [contractId],
  );
  if (!contract) return { contractsScanned: 0, issuesCreated: 0, issueIds: [] };

  const changes = getDb().all<{ id: string }>(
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
