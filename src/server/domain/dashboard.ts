/**
 * The overview figures.
 *
 * Every number is computed from the same tables the detail pages read, so the
 * headline "98% compliant" and the contracts list can never disagree. Nothing
 * here is cached or stored.
 */
import { getDb } from "../db/driver";
import { listCoverage, type CountryCoverage } from "./organizations";
import { listChanges, type ChangeSummary } from "./regulatory";
import { listIssues, type IssueSummary } from "./issues";
import { deriveComplianceStatus } from "./contracts";

export interface DashboardOverview {
  compliantPercent: number;
  activeContracts: number;
  /** Active contracts assessed against at least one rule pack with nothing open. */
  compliantContracts: number;
  /** Active contracts no verified rule could be run against. Never counted as compliant. */
  notAssessedContracts: number;
  contractsAffected: number;
  changesRequiringReview: number;
  countriesMonitored: number;
  countriesWithEmployees: number;
  employeesCovered: number;
  openIssues: number;
  pendingApprovals: number;
  nextEffectiveDate: string | null;
  lastMonitoringRunAt: string | null;
  coverage: CountryCoverage[];
  attention: ChangeSummary[];
  reviewQueue: IssueSummary[];
}

export async function getDashboard(organizationId: string): Promise<DashboardOverview> {
  const db = getDb();

  const contractRows = await db.all<{
    status: string;
    country_code: string;
    subdivision_code: string | null;
    actionable_issues: number;
    in_flight_issues: number;
  }>(
    `SELECT c.status, c.country_code, e.subdivision_code,
            (SELECT COUNT(*) FROM compliance_issues i
               WHERE i.contract_id = c.id AND i.status IN ('detected', 'draft_generated')) AS actionable_issues,
            (SELECT COUNT(*) FROM compliance_issues i
               WHERE i.contract_id = c.id AND i.status IN ('analyzing', 'in_review')) AS in_flight_issues
     FROM contracts c
     JOIN employees e ON e.id = c.employee_id
     WHERE c.organization_id = ? AND c.status = 'active'`,
    [organizationId],
  );
  const statuses = contractRows.map((row) => deriveComplianceStatus(row));

  const employees = await db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM employees WHERE organization_id = ? AND status = 'active'",
    [organizationId],
  );

  const openIssues = await db.get<{ count: number; pending: number }>(
    `SELECT
       (SELECT COUNT(*) FROM compliance_issues
          WHERE organization_id = ? AND status NOT IN ('approved', 'rejected', 'dismissed')) AS count,
       (SELECT COUNT(*) FROM compliance_issues
          WHERE organization_id = ? AND status IN ('draft_generated', 'in_review')) AS pending`,
    [organizationId, organizationId],
  );

  const lastRun = await db.get<{ started_at: string }>(
    "SELECT started_at FROM monitoring_runs WHERE status = 'completed' ORDER BY started_at DESC LIMIT 1",
  );

  const nextEffective = await db.get<{ effective_date: string }>(
    `SELECT MIN(rc.effective_date) AS effective_date
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.organization_id = ? AND i.status NOT IN ('approved', 'rejected', 'dismissed')
       AND rc.effective_date_known = 1 AND rc.change_kind != 'baseline'
       AND rc.effective_date >= ?`,
    [organizationId, new Date().toISOString().slice(0, 10)],
  );

  const coverage = await listCoverage(organizationId);
  const changes = await listChanges(organizationId, { relevantOnly: true });
  const attention = changes.filter(
    (c) => c.status === "action_required" || c.status === "in_review",
  );
  const reviewQueue = await listIssues(organizationId, { openOnly: true });

  const activeContracts = contractRows.length;
  const compliantContracts = statuses.filter((status) => status === "compliant").length;
  const notAssessedContracts = statuses.filter((status) => status === "not_assessed").length;
  const affected = statuses.filter(
    (status) => status === "action_needed" || status === "in_review",
  ).length;
  const assessed = activeContracts - notAssessedContracts;

  return {
    // Of the contracts that could be assessed — unassessed ones are not a pass.
    compliantPercent: assessed === 0 ? 0 : Math.round((compliantContracts / assessed) * 100),
    activeContracts,
    compliantContracts,
    notAssessedContracts,
    contractsAffected: affected,
    changesRequiringReview: attention.length,
    countriesMonitored: coverage.filter((c) => c.monitored).length,
    countriesWithEmployees: coverage.length,
    employeesCovered: employees?.count ?? 0,
    openIssues: openIssues?.count ?? 0,
    pendingApprovals: openIssues?.pending ?? 0,
    nextEffectiveDate: nextEffective?.effective_date ?? null,
    lastMonitoringRunAt: lastRun?.started_at ?? null,
    coverage,
    attention,
    reviewQueue: reviewQueue.slice(0, 8),
  };
}
