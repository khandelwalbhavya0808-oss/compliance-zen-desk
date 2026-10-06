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

export interface DashboardOverview {
  compliantPercent: number;
  activeContracts: number;
  compliantContracts: number;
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

export function getDashboard(organizationId: string): DashboardOverview {
  const db = getDb();

  const contracts = db.get<{ total: number; affected: number }>(
    `SELECT
       (SELECT COUNT(*) FROM contracts WHERE organization_id = ? AND status = 'active') AS total,
       (SELECT COUNT(DISTINCT contract_id) FROM compliance_issues
          WHERE organization_id = ? AND status NOT IN ('approved', 'rejected', 'dismissed')) AS affected`,
    [organizationId, organizationId],
  );

  const employees = db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM employees WHERE organization_id = ? AND status = 'active'",
    [organizationId],
  );

  const openIssues = db.get<{ count: number; pending: number }>(
    `SELECT
       (SELECT COUNT(*) FROM compliance_issues
          WHERE organization_id = ? AND status NOT IN ('approved', 'rejected', 'dismissed')) AS count,
       (SELECT COUNT(*) FROM compliance_issues
          WHERE organization_id = ? AND status IN ('draft_generated', 'in_review')) AS pending`,
    [organizationId, organizationId],
  );

  const lastRun = db.get<{ started_at: string }>(
    "SELECT started_at FROM monitoring_runs WHERE status = 'completed' ORDER BY started_at DESC LIMIT 1",
  );

  const nextEffective = db.get<{ effective_date: string }>(
    `SELECT MIN(rc.effective_date) AS effective_date
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.organization_id = ? AND i.status NOT IN ('approved', 'rejected', 'dismissed')`,
    [organizationId],
  );

  const coverage = listCoverage(organizationId);
  const changes = listChanges(organizationId, { relevantOnly: true });
  const attention = changes.filter(
    (c) => c.status === "action_required" || c.status === "in_review",
  );
  const reviewQueue = listIssues(organizationId, { openOnly: true });

  const activeContracts = contracts?.total ?? 0;
  const affected = contracts?.affected ?? 0;
  const compliantContracts = Math.max(activeContracts - affected, 0);

  return {
    compliantPercent:
      activeContracts === 0 ? 100 : Math.round((compliantContracts / activeContracts) * 100),
    activeContracts,
    compliantContracts,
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
