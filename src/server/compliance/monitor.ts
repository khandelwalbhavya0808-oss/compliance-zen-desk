/**
 * Regulatory monitoring.
 *
 * One pass over the active sources: fetch what each publishes, keep what is new
 * (deduplicated on source + external id), store it, decide who it affects, and
 * tell them. Every pass is recorded in `monitoring_runs`, and every source in
 * it in `source_checks`, so "when did we last look at this source, did the
 * check work, and what did we find?" is answerable — which is the question an
 * auditor asks about a monitoring claim.
 *
 * Three outcomes are kept distinct and never collapsed into each other:
 *   ok            — the source was reached and read;
 *   manual_review — the source has no automated interface, so nothing was read;
 *   error         — the check failed. The last successful check is left as it
 *                   was; a failure is never recorded as "nothing changed".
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
import {
  baselineEntries,
  getConnector,
  isoDay,
  type ConnectorResult,
  type NormalizedEntry,
  type SourceRecord,
} from "./connectors";
import {
  COUNTRY_DIRECTORY,
  JURISDICTION_PACKS,
  getRule,
  getSourceDefinition,
  isMonitored,
} from "./registry";
import { SUPRANATIONAL_JURISDICTIONS } from "@/shared/jurisdictions";
import type { SourceDefinition } from "./rules";

export interface MonitoringOutcome {
  runId: string;
  sourcesChecked: number;
  sourcesFailed: number;
  sourcesManual: number;
  sourcesSkipped: number;
  changesFound: number;
  issuesCreated: number;
  newChanges: Array<{
    id: string;
    title: string;
    countryCode: string;
    effectiveDate: string | null;
  }>;
}

function monitoringMode(definition: SourceDefinition): string {
  if (definition.connector === "manual") return "manual";
  if (definition.connector === "static_feed") return "sample_feed";
  return "automated";
}

function retrievalMethod(definition: SourceDefinition): string {
  if (definition.retrievalMethod) return definition.retrievalMethod;
  if (definition.connector === "static_feed") return "static_feed";
  if (definition.connector === "manual") return "manual";
  return "api";
}

/** Idempotently writes the jurisdiction registry and its sources into the database. */
export async function bootstrapJurisdictions(): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();

  await db.transaction(async () => {
    const jurisdictions = [
      ...COUNTRY_DIRECTORY.map((country) => ({ ...country, supranational: 0 })),
      ...SUPRANATIONAL_JURISDICTIONS.map((entry) => ({ ...entry, supranational: 1 })),
    ];
    for (const country of jurisdictions) {
      const pack = JURISDICTION_PACKS.find((p) => p.countryCode === country.code);
      // "Monitoring enabled" means verified rules run against contracts there.
      // A country with registered sources but no rules is not monitored.
      await db.run(
        `INSERT INTO countries (code, name, monitoring_enabled, rule_pack_version, is_supranational, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           name = excluded.name,
           monitoring_enabled = excluded.monitoring_enabled,
           rule_pack_version = excluded.rule_pack_version,
           is_supranational = excluded.is_supranational`,
        [
          country.code,
          country.name,
          isMonitored(country.code) ? 1 : 0,
          pack?.rulePackVersion ?? null,
          country.supranational,
          now,
        ],
      );
    }

    for (const pack of JURISDICTION_PACKS) {
      for (const source of pack.sources) {
        const metadata = [
          source.sourceUrl,
          source.sourceType,
          source.connector,
          source.key,
          source.jurisdictionLevel ?? "national",
          source.subdivisionCode ?? null,
          source.authorityType ?? source.sourceType,
          JSON.stringify(source.legalCategories ?? []),
          retrievalMethod(source),
          monitoringMode(source),
          source.accessNotes ?? null,
          source.lastVerified ?? null,
          source.verification ?? "unverified",
          JSON.stringify({
            ...(source.config ?? {}),
            ...(source.availableApi ? { availableApi: source.availableApi } : {}),
          }),
          source.language ?? null,
          source.checkIntervalHours ?? null,
        ];

        // The registry key is the stable identity; the name match keeps
        // records created before keys existed attached to their key.
        const existing = await db.get<{ id: string }>(
          `SELECT id FROM regulatory_sources
           WHERE source_key = ? OR (source_key IS NULL AND country_code = ? AND source_name = ?)
           ORDER BY CASE WHEN source_key = ? THEN 0 ELSE 1 END
           LIMIT 1`,
          [source.key, pack.countryCode, source.sourceName, source.key],
        );

        if (existing) {
          // Registry metadata is owned by the pack; check results are not touched.
          await db.run(
            `UPDATE regulatory_sources SET
               source_url = ?, source_type = ?, connector = ?, source_key = ?, jurisdiction_level = ?,
               subdivision_code = ?, authority_type = ?, legal_categories = ?, retrieval_method = ?,
               monitoring_status = ?, access_notes = ?, last_verified_at = ?, verification_status = ?,
               config = ?, language = ?, check_interval_hours = ?, source_name = ?
             WHERE id = ?`,
            [...metadata, source.sourceName, existing.id],
          );
          continue;
        }

        await db.run(
          `INSERT INTO regulatory_sources
             (id, country_code, source_name, source_url, source_type, connector, source_key, jurisdiction_level,
              subdivision_code, authority_type, legal_categories, retrieval_method, monitoring_status,
              access_notes, last_verified_at, verification_status, config, language, check_interval_hours,
              is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [newId("src"), pack.countryCode, source.sourceName, ...metadata, now],
        );
      }
    }
  });
}

export interface RunOptions {
  sourceIds?: string[] | undefined;
  triggeredBy?: string | undefined;
  /**
   * Ignore bundled sample-feed entries published on or after this date. The
   * seed uses it to leave the most recent sample publication undiscovered, so
   * the first monitoring run in a demo finds something new.
   */
  publishedBefore?: string | undefined;
  /** Skip notifications while seeding. */
  silent?: boolean | undefined;
  /**
   * Whether to call sources over the network. Off while seeding and in tests,
   * so a seed never depends on — or claims anything about — a live source.
   */
  liveConnectors?: boolean | undefined;
  /** The organisation a scheduled run is made for; recorded on the run. */
  organizationId?: string | undefined;
  /** Injected in tests. */
  fetchImpl?: typeof fetch | undefined;
  /** Pause before retrying a network failure; tests set it to 0. */
  retryDelayMs?: number | undefined;
}

interface StoredChange {
  id: string;
  entry: NormalizedEntry;
}

async function storeEntry(
  source: SourceRecord,
  entry: NormalizedEntry,
): Promise<StoredChange | null> {
  const db = getDb();
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM regulatory_changes WHERE source_id = ? AND external_id = ?",
    [source.id, entry.externalId],
  );
  if (existing) return null;

  const rule = entry.ruleKey ? getRule(entry.ruleKey) : undefined;
  const changeId = newId("chg");
  const now = new Date().toISOString();

  await db.run(
    `INSERT INTO regulatory_changes
       (id, country_code, source_id, external_id, rule_key, topic, title, description, source_reference,
        publication_date, effective_date, effective_date_known, severity, status, requirements,
        change_kind, verification_status, jurisdiction_level, subdivision_scope, provision, source_url,
        verified_at, instrument_type, official_identifier, related_rule_key, detected_at, created_at,
        updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      // The column predates unknown dates; the flag beside it is what is read.
      entry.effectiveDate ?? entry.publicationDate,
      entry.effectiveDate ? 1 : 0,
      entry.severity,
      !rule || rule.contractImpact === "process_only" ? "monitoring" : "detected",
      JSON.stringify(entry.requirements),
      entry.changeKind,
      entry.verificationStatus,
      entry.jurisdictionLevel,
      entry.subdivisionScope ? JSON.stringify(entry.subdivisionScope) : null,
      entry.provision,
      entry.sourceUrl,
      entry.verifiedAt,
      entry.instrumentType ?? null,
      entry.officialIdentifier ?? null,
      entry.relatedRuleKey ?? null,
      now,
      now,
      now,
    ],
  );
  return { id: changeId, entry };
}

async function writeSnapshots(
  sourceId: string,
  result: ConnectorResult,
  checkedAt: string,
): Promise<void> {
  const db = getDb();
  for (const snapshot of result.snapshots) {
    await db.run(
      `INSERT INTO source_documents
         (id, source_id, document_key, title, url, version_marker, first_seen_at, last_seen_at, last_changed_at,
          instrument_type, related_rule_key, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(source_id, document_key) DO UPDATE SET
         title = excluded.title,
         url = excluded.url,
         version_marker = excluded.version_marker,
         instrument_type = excluded.instrument_type,
         related_rule_key = excluded.related_rule_key,
         metadata = excluded.metadata,
         last_seen_at = excluded.last_seen_at,
         last_changed_at = CASE WHEN ? = 1 THEN excluded.last_seen_at ELSE source_documents.last_changed_at END`,
      [
        newId("sdc"),
        sourceId,
        snapshot.documentKey,
        snapshot.title,
        snapshot.url,
        snapshot.versionMarker,
        checkedAt,
        checkedAt,
        snapshot.changed ? checkedAt : null,
        snapshot.instrumentType ?? null,
        snapshot.relatedRuleKey ?? null,
        JSON.stringify(snapshot.metadata ?? {}),
        snapshot.changed ? 1 : 0,
      ],
    );
  }
}

async function recordSourceCheck(input: {
  runId: string;
  sourceId: string;
  checkedAt: string;
  outcome: "ok" | "manual" | "error" | "skipped";
  entriesFound: number;
  changesRecorded: number;
  error?: string | undefined;
}): Promise<void> {
  await getDb().run(
    `INSERT INTO source_checks (id, run_id, source_id, checked_at, outcome, entries_found, changes_recorded, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("chk"),
      input.runId,
      input.sourceId,
      input.checkedAt,
      input.outcome,
      input.entriesFound,
      input.changesRecorded,
      input.error ?? null,
    ],
  );
}

async function announce(source: SourceRecord, stored: StoredChange): Promise<void> {
  const db = getDb();
  const { entry } = stored;
  const organizations = await db.all<{ id: string }>(
    "SELECT DISTINCT organization_id AS id FROM contracts WHERE country_code = ?",
    [source.country_code],
  );
  const baseline = entry.changeKind === "baseline";

  for (const organization of organizations) {
    // A provision already in force is not news; it is recorded and audited but
    // not announced as a "new legal change".
    if (!baseline) {
      await notify({
        organizationId: organization.id,
        type: "regulatory_change_detected",
        title: entry.title,
        body: `${entry.description} Source: ${entry.sourceReference}.${
          entry.effectiveDate ? ` Effective ${entry.effectiveDate}.` : ""
        }`,
        entityType: "regulatory_change",
        entityId: stored.id,
        link: `/app/changes/${stored.id}`,
      });
    }
    await recordAudit({
      organizationId: organization.id,
      actorLabel: SYSTEM_ACTOR.label,
      actorRole: SYSTEM_ACTOR.role,
      action: baseline ? "Recorded provision in force" : "Detected legal change",
      entityType: "regulatory_change",
      entityId: stored.id,
      summary: entry.title,
      metadata: {
        country: source.country_code,
        source: source.source_name,
        kind: entry.changeKind,
        verification: entry.verificationStatus,
      },
      reason: entry.sourceReference,
    });
  }
}

/**
 * Records the verified provisions already in force for one country — the
 * curated baselines every monitoring run loads first — through the same
 * store-and-assess steps a run uses. No source is contacted and no source's
 * check status moves, so this never claims a check happened. Already-recorded
 * provisions are skipped; returns how many were newly recorded.
 *
 * A fresh deployment that has not yet run a monitoring check has none of these
 * on file, and a contract uploaded then would be assessed against nothing.
 */
export async function recordVerifiedProvisions(countryCode: string): Promise<number> {
  const sources = await getDb().all<SourceRecord>(
    `SELECT id, country_code, source_name, source_url, source_type, connector, last_checked_at
     FROM regulatory_sources WHERE is_active = 1 AND country_code = ?`,
    [countryCode],
  );
  let recorded = 0;
  for (const source of sources) {
    const definition = getSourceDefinition(source.country_code, source.source_name);
    for (const entry of baselineEntries(definition)) {
      const change = await storeEntry(source, entry);
      if (!change) continue;
      recorded += 1;
      await assessChange(change.id);
      await announce(source, change);
    }
  }
  return recorded;
}

/**
 * Records the verified provisions of every country that has any, through
 * `recordVerifiedProvisions` — the same store-and-assess steps a monitoring
 * run uses. Called at bootstrap so a fresh deployment can assess a contract
 * on day one instead of after its first monitoring pass. Contacts no source.
 */
export async function recordAllVerifiedProvisions(): Promise<number> {
  let recorded = 0;
  for (const pack of JURISDICTION_PACKS) {
    if (!pack.sources.some((source) => (source.baselines ?? []).length > 0)) continue;
    recorded += await recordVerifiedProvisions(pack.countryCode);
  }
  return recorded;
}

export async function runMonitoringCheck(options: RunOptions = {}): Promise<MonitoringOutcome> {
  const db = getDb();
  const runId = newId("run");
  const startedAt = new Date().toISOString();
  const today = isoDay(0);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const live = options.liveConnectors ?? true;

  await db.run(
    `INSERT INTO monitoring_runs (id, source_id, organization_id, triggered_by, started_at, status, changes_found, issues_created)
     VALUES (?, NULL, ?, ?, ?, 'running', 0, 0)`,
    [runId, options.organizationId ?? null, options.triggeredBy ?? "scheduler", startedAt],
  );

  const columns =
    "id, country_code, source_name, source_url, source_type, connector, last_checked_at";
  const sources = options.sourceIds?.length
    ? await db.all<SourceRecord>(
        `SELECT ${columns} FROM regulatory_sources
         WHERE is_active = 1 AND id IN (${options.sourceIds.map(() => "?").join(", ")})`,
        options.sourceIds,
      )
    : await db.all<SourceRecord>(`SELECT ${columns} FROM regulatory_sources WHERE is_active = 1`);

  const outcome: MonitoringOutcome = {
    runId,
    sourcesChecked: 0,
    sourcesFailed: 0,
    sourcesManual: 0,
    sourcesSkipped: 0,
    changesFound: 0,
    issuesCreated: 0,
    newChanges: [],
  };
  const failures: string[] = [];

  for (const source of sources) {
    const checkedAt = new Date().toISOString();
    const definition = getSourceDefinition(source.country_code, source.source_name);
    const stored: StoredChange[] = [];

    // Verified provision records are curated, not fetched: they load whether
    // or not the source can be reached today.
    for (const entry of baselineEntries(definition)) {
      const change = await storeEntry(source, entry);
      if (change) stored.push(change);
    }

    let checkOutcome: "ok" | "manual" | "error" | "skipped" = "ok";
    let entriesFound = 0;
    let errorMessage: string | undefined;

    try {
      const connector = getConnector(source.connector);
      if (connector.live && !live) {
        checkOutcome = "skipped";
      } else {
        const previous = new Map(
          (
            await db.all<{ document_key: string; version_marker: string }>(
              "SELECT document_key, version_marker FROM source_documents WHERE source_id = ?",
              [source.id],
            )
          ).map((row) => [row.document_key, row.version_marker]),
        );
        const result = await connector.check(source, {
          today,
          fetch: fetchImpl,
          previousMarker: (key) => previous.get(key),
          retryDelayMs: options.retryDelayMs,
        });
        checkOutcome = result.outcome;
        entriesFound = result.documentsChecked;

        await db.transaction(async () => {
          for (const entry of result.entries) {
            if (
              source.connector === "static_feed" &&
              options.publishedBefore &&
              entry.publicationDate >= options.publishedBefore
            ) {
              continue;
            }
            const change = await storeEntry(source, entry);
            if (change) stored.push(change);
          }
          await writeSnapshots(source.id, result, checkedAt);
        });
      }
    } catch (error) {
      checkOutcome = "error";
      errorMessage = (error instanceof Error ? error.message : "Unknown error").slice(0, 300);
      failures.push(`${source.source_name}: ${errorMessage}`);
      logger.error("monitor.source_failed", { source: source.source_name, error: errorMessage });
    }

    const recordedNew = stored.some((change) => change.entry.changeKind !== "baseline");
    switch (checkOutcome) {
      case "ok":
        outcome.sourcesChecked += 1;
        await db.run(
          `UPDATE regulatory_sources SET last_checked_at = ?, last_status = 'ok', last_success_at = ?,
             last_error = NULL, last_change_at = CASE WHEN ? = 1 THEN ? ELSE last_change_at END
           WHERE id = ?`,
          [checkedAt, checkedAt, recordedNew ? 1 : 0, checkedAt, source.id],
        );
        break;
      case "manual":
        outcome.sourcesManual += 1;
        // Nothing was read, so last_checked_at and last_success_at do not move.
        await db.run(
          "UPDATE regulatory_sources SET last_status = 'manual_review', last_error = NULL WHERE id = ?",
          [source.id],
        );
        break;
      case "skipped":
        outcome.sourcesSkipped += 1;
        break;
      case "error":
        outcome.sourcesFailed += 1;
        // last_success_at is deliberately left alone: the previous good check
        // stays the last good check.
        await db.run(
          "UPDATE regulatory_sources SET last_checked_at = ?, last_status = 'error', last_error = ? WHERE id = ?",
          [checkedAt, errorMessage ?? "Unknown error", source.id],
        );
        break;
    }

    await recordSourceCheck({
      runId,
      sourceId: source.id,
      checkedAt,
      outcome: checkOutcome,
      entriesFound,
      changesRecorded: stored.length,
      error: errorMessage,
    });

    for (const change of stored) {
      outcome.changesFound += 1;
      outcome.newChanges.push({
        id: change.id,
        title: change.entry.title,
        countryCode: source.country_code,
        effectiveDate: change.entry.effectiveDate,
      });

      const assessment = await assessChange(change.id);
      outcome.issuesCreated += assessment.issuesCreated;

      if (!options.silent) await announce(source, change);
    }
  }

  await db.run(
    `UPDATE monitoring_runs SET finished_at = ?, status = ?, changes_found = ?, issues_created = ?,
       sources_failed = ?, error = ?
     WHERE id = ?`,
    [
      new Date().toISOString(),
      outcome.sourcesFailed > 0 ? "completed_with_errors" : "completed",
      outcome.changesFound,
      outcome.issuesCreated,
      outcome.sourcesFailed,
      failures.length > 0 ? failures.join("\n").slice(0, 2000) : null,
      runId,
    ],
  );

  if (!options.silent) await notifyUpcomingEffectiveDates();

  return outcome;
}

/**
 * Warns once about regulations that take effect within 30 days while issues
 * are still open. Provisions already in force, and changes whose effective date
 * is unknown, have no deadline to warn about. Notifications are deduplicated
 * against what was already sent for the same change.
 */
export async function notifyUpcomingEffectiveDates(withinDays = 30): Promise<number> {
  const db = getDb();
  const horizon = new Date();
  horizon.setUTCDate(horizon.getUTCDate() + withinDays);
  const horizonDate = horizon.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);

  const rows = await db.all<{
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
       AND rc.effective_date_known = 1 AND rc.change_kind != 'baseline'
       AND rc.effective_date BETWEEN ? AND ?
     GROUP BY i.organization_id, rc.id`,
    [today, horizonDate],
  );

  let sent = 0;
  for (const row of rows) {
    const alreadySent = await db.get<{ count: number }>(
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
