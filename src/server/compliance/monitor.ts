/**
 * Regulatory monitoring.
 *
 * One pass over the active sources: fetch what each publishes, keep what is new
 * (deduplicated on source + external id), store it, decide who it affects, and
 * tell them. Every pass is recorded in `monitoring_runs`, so "when did we last
 * look at the German gazette, and what did we find?" is answerable — which is
 * the question an auditor asks about a monitoring claim.
 *
 * The same function backs the scheduled check and the manual one in the
 * interface; there is no separate demo path.
 */
import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { logger } from "../core/logger";
import { notify } from "../notifications/dispatcher";
import { recordAudit } from "../domain/audit";
import { SYSTEM_ACTOR } from "../auth/context";
import { assessChange } from "./applicability";
import { getConnector, type SourceRecord } from "./connectors";
import { COUNTRY_DIRECTORY, JURISDICTION_PACKS, getRule } from "./registry";

export interface MonitoringOutcome {
  runId: string;
  sourcesChecked: number;
  changesFound: number;
  issuesCreated: number;
  newChanges: Array<{ id: string; title: string; countryCode: string; effectiveDate: string }>;
}

/** Idempotently writes the jurisdiction registry and its sources into the database. */
export function bootstrapJurisdictions(): void {
  const db = getDb();
  const now = new Date().toISOString();

  db.transaction(() => {
    for (const country of COUNTRY_DIRECTORY) {
      const pack = JURISDICTION_PACKS.find((p) => p.countryCode === country.code);
      db.run(
        `INSERT INTO countries (code, name, monitoring_enabled, rule_pack_version, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           name = excluded.name,
           monitoring_enabled = excluded.monitoring_enabled,
           rule_pack_version = excluded.rule_pack_version`,
        [country.code, country.name, pack ? 1 : 0, pack?.rulePackVersion ?? null, now],
      );
    }

    for (const pack of JURISDICTION_PACKS) {
      for (const source of pack.sources) {
        const existing = db.get<{ id: string }>(
          "SELECT id FROM regulatory_sources WHERE country_code = ? AND source_name = ?",
          [pack.countryCode, source.sourceName],
        );
        if (existing) continue;
        db.run(
          `INSERT INTO regulatory_sources
             (id, country_code, source_name, source_url, source_type, connector, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          [
            newId("src"),
            pack.countryCode,
            source.sourceName,
            source.sourceUrl,
            source.sourceType,
            source.connector,
            now,
          ],
        );
      }
    }
  });
}

interface RunOptions {
  sourceIds?: string[];
  triggeredBy?: string;
  /**
   * Ignore anything published on or after this date. The seed uses it to leave
   * the most recent publication undiscovered, so the first monitoring run in a
   * demo finds something genuinely new.
   */
  publishedBefore?: string;
  /** Skip notifications while seeding a fresh organisation. */
  silent?: boolean;
}

export async function runMonitoringCheck(options: RunOptions = {}): Promise<MonitoringOutcome> {
  const db = getDb();
  const runId = newId("run");
  const startedAt = new Date().toISOString();

  db.run(
    `INSERT INTO monitoring_runs (id, source_id, triggered_by, started_at, status, changes_found, issues_created)
     VALUES (?, NULL, ?, ?, 'running', 0, 0)`,
    [runId, options.triggeredBy ?? "scheduler", startedAt],
  );

  const sources = options.sourceIds?.length
    ? db.all<SourceRecord>(
        `SELECT id, country_code, source_name, source_url, source_type, connector, last_checked_at
         FROM regulatory_sources
         WHERE is_active = 1 AND id IN (${options.sourceIds.map(() => "?").join(", ")})`,
        options.sourceIds,
      )
    : db.all<SourceRecord>(
        `SELECT id, country_code, source_name, source_url, source_type, connector, last_checked_at
         FROM regulatory_sources WHERE is_active = 1`,
      );

  const outcome: MonitoringOutcome = {
    runId,
    sourcesChecked: sources.length,
    changesFound: 0,
    issuesCreated: 0,
    newChanges: [],
  };

  for (const source of sources) {
    const checkedAt = new Date().toISOString();
    try {
      const entries = await getConnector(source.connector).fetchEntries(source);

      for (const entry of entries) {
        if (options.publishedBefore && entry.publicationDate >= options.publishedBefore) continue;

        const existing = db.get<{ id: string }>(
          "SELECT id FROM regulatory_changes WHERE source_id = ? AND external_id = ?",
          [source.id, entry.externalId],
        );
        if (existing) continue;

        const rule = getRule(entry.ruleKey);
        const changeId = newId("chg");
        const now = new Date().toISOString();

        db.run(
          `INSERT INTO regulatory_changes
             (id, country_code, source_id, external_id, rule_key, topic, title, description, source_reference,
              publication_date, effective_date, severity, status, requirements, detected_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            changeId,
            source.country_code,
            source.id,
            entry.externalId,
            entry.ruleKey,
            entry.topic,
            entry.title,
            entry.description,
            entry.sourceReference,
            entry.publicationDate,
            entry.effectiveDate,
            entry.severity,
            rule?.contractImpact === "process_only" ? "monitoring" : "detected",
            JSON.stringify(entry.requirements),
            now,
            now,
            now,
          ],
        );

        outcome.changesFound += 1;
        outcome.newChanges.push({
          id: changeId,
          title: entry.title,
          countryCode: source.country_code,
          effectiveDate: entry.effectiveDate,
        });

        const assessment = await assessChange(changeId);
        outcome.issuesCreated += assessment.issuesCreated;

        if (!options.silent) {
          const organizations = db.all<{ id: string }>(
            "SELECT DISTINCT organization_id AS id FROM contracts WHERE country_code = ?",
            [source.country_code],
          );
          for (const organization of organizations) {
            await notify({
              organizationId: organization.id,
              type: "regulatory_change_detected",
              title: `${entry.title}`,
              body: `${entry.description} Source: ${entry.sourceReference}. Effective ${entry.effectiveDate}.`,
              entityType: "regulatory_change",
              entityId: changeId,
              link: `/app/changes/${changeId}`,
            });
            recordAudit({
              organizationId: organization.id,
              actorLabel: SYSTEM_ACTOR.label,
              actorRole: SYSTEM_ACTOR.role,
              action: "Detected legal change",
              entityType: "regulatory_change",
              entityId: changeId,
              summary: entry.title,
              metadata: { country: source.country_code, source: source.source_name },
              reason: entry.sourceReference,
            });
          }
        }
      }

      db.run("UPDATE regulatory_sources SET last_checked_at = ?, last_status = 'ok' WHERE id = ?", [
        checkedAt,
        source.id,
      ]);
    } catch (error) {
      logger.error("monitor.source_failed", error);
      db.run(
        "UPDATE regulatory_sources SET last_checked_at = ?, last_status = 'error' WHERE id = ?",
        [checkedAt, source.id],
      );
    }
  }

  db.run(
    "UPDATE monitoring_runs SET finished_at = ?, status = 'completed', changes_found = ?, issues_created = ? WHERE id = ?",
    [new Date().toISOString(), outcome.changesFound, outcome.issuesCreated, runId],
  );

  if (!options.silent) await notifyUpcomingEffectiveDates();

  return outcome;
}

/**
 * Warns once about regulations that take effect within 30 days while issues
 * are still open. Notifications are deduplicated against what was already sent
 * for the same change.
 */
export async function notifyUpcomingEffectiveDates(withinDays = 30): Promise<number> {
  const db = getDb();
  const horizon = new Date();
  horizon.setUTCDate(horizon.getUTCDate() + withinDays);
  const horizonDate = horizon.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);

  const rows = db.all<{
    organization_id: string;
    change_id: string;
    title: string;
    effective_date: string;
    open_issues: number;
  }>(
    `SELECT i.organization_id, rc.id AS change_id, rc.title, rc.effective_date, COUNT(*) AS open_issues
     FROM compliance_issues i
     JOIN regulatory_changes rc ON rc.id = i.regulatory_change_id
     WHERE i.status NOT IN ('approved', 'rejected', 'dismissed')
       AND rc.effective_date BETWEEN ? AND ?
     GROUP BY i.organization_id, rc.id`,
    [today, horizonDate],
  );

  let sent = 0;
  for (const row of rows) {
    const alreadySent = db.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM notifications
       WHERE organization_id = ? AND type = 'effective_date_upcoming' AND entity_id = ?`,
      [row.organization_id, row.change_id],
    );
    if ((alreadySent?.count ?? 0) > 0) continue;

    await notify({
      organizationId: row.organization_id,
      type: "effective_date_upcoming",
      title: `Takes effect ${row.effective_date} — ${row.title}`,
      body: `${row.open_issues} contract${row.open_issues === 1 ? "" : "s"} still need a decision before this regulation applies.`,
      entityType: "regulatory_change",
      entityId: row.change_id,
      link: `/app/changes/${row.change_id}`,
    });
    sent += 1;
  }
  return sent;
}
