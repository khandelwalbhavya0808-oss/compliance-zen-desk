/**
 * Scheduled monitoring: what an external scheduler (cron, a platform's job
 * runner) calls so that sources are checked without anyone clicking
 * "Run monitoring check".
 *
 * One pass runs `runMonitoringCheck` — the same code path as the manual
 * trigger — once per organisation that employs people in a monitored
 * jurisdiction, and once more for EU-level sources, which belong to no country
 * of employment. Each run is recorded in `monitoring_runs` as triggered by
 * "scheduler", with the organisation it was made for.
 *
 * Only sources with an automated connector are scheduled. Manual sources need
 * a person, and the bundled sample feeds hold illustrative entries that must
 * never be published as news by a timer. A source is checked only once it is
 * due: `check_interval_hours` after its last check, or daily when the registry
 * gives no interval. Sources are shared between organisations, so a source
 * checked for one organisation is not due again for the next one in the same
 * pass — every source is fetched at most once per interval.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { getDb } from "../db/driver";
import { AppError } from "../core/errors";
import { logger } from "../core/logger";
import { enforceRateLimit, RATE_LIMITS } from "../core/rate-limit";
import { recordAudit } from "../domain/audit";
import { SYSTEM_ACTOR } from "../auth/context";
import { ensureBootstrapped } from "../bootstrap";
import { getConnector } from "./connectors";
import { isMonitored } from "./registry";
import { runMonitoringCheck, type MonitoringOutcome, type RunOptions } from "./monitor";

/** How scheduled runs are attributed in the run history. */
export const SCHEDULER = "scheduler";

/** Interval for automated sources the registry gives none (the US and UK APIs). */
export const DEFAULT_CHECK_INTERVAL_HOURS = 24;

/** Shorter secrets are treated as not configured. */
export const MIN_TRIGGER_SECRET_LENGTH = 32;

export interface ScheduledMonitoringOptions {
  /** Off in tests, as everywhere else: see `RunOptions.liveConnectors`. */
  liveConnectors?: boolean | undefined;
  fetchImpl?: typeof fetch | undefined;
  retryDelayMs?: number | undefined;
  /** Replaces `runMonitoringCheck` in tests. */
  runCheck?: ((options: RunOptions) => Promise<MonitoringOutcome>) | undefined;
}

export interface ScheduledRunSummary {
  /** NULL for the shared run over EU-level sources. */
  organizationId: string | null;
  status: "completed" | "nothing_due" | "failed";
  runId?: string;
  sourcesDue: number;
  sourcesChecked?: number;
  sourcesFailed?: number;
  sourcesManual?: number;
  sourcesSkipped?: number;
  changesFound?: number;
  issuesCreated?: number;
}

interface SourceRow {
  id: string;
  connector: string;
  check_interval_hours: number | null;
  last_checked_at: string | null;
}

function isAutomated(connector: string): boolean {
  try {
    return getConnector(connector).live;
  } catch {
    return false;
  }
}

export function isDue(
  source: Pick<SourceRow, "check_interval_hours" | "last_checked_at">,
  now: Date,
): boolean {
  if (!source.last_checked_at) return true;
  const last = Date.parse(source.last_checked_at);
  if (Number.isNaN(last)) return true;
  const hours = source.check_interval_hours ?? DEFAULT_CHECK_INTERVAL_HOURS;
  return now.getTime() - last >= hours * 3_600_000;
}

/** Organisations with active employees in a monitored jurisdiction, and those jurisdictions. */
async function monitoredOrganizations(): Promise<
  Array<{ organizationId: string; countries: string[] }>
> {
  const rows = await getDb().all<{ organization_id: string; country_code: string }>(
    `SELECT DISTINCT e.organization_id, e.country_code
     FROM employees e
     JOIN countries c ON c.code = e.country_code
     WHERE e.status = 'active' AND c.monitoring_enabled = 1 AND c.is_supranational = 0
     ORDER BY e.organization_id, e.country_code`,
  );
  const byOrganization = new Map<string, string[]>();
  for (const row of rows) {
    if (!isMonitored(row.country_code)) continue;
    const countries = byOrganization.get(row.organization_id) ?? [];
    countries.push(row.country_code);
    byOrganization.set(row.organization_id, countries);
  }
  return [...byOrganization].map(([organizationId, countries]) => ({ organizationId, countries }));
}

async function dueSourceIds(countries: string[] | "supranational"): Promise<string[]> {
  const columns = "id, connector, check_interval_hours, last_checked_at";
  const rows =
    countries === "supranational"
      ? await getDb().all<SourceRow>(
          `SELECT ${columns} FROM regulatory_sources
           WHERE is_active = 1
             AND country_code IN (SELECT code FROM countries WHERE is_supranational = 1)
           ORDER BY id`,
        )
      : await getDb().all<SourceRow>(
          `SELECT ${columns} FROM regulatory_sources
           WHERE is_active = 1 AND country_code IN (${countries.map(() => "?").join(", ")})
           ORDER BY id`,
          countries,
        );
  // Evaluated when this organisation's turn comes, so a source an earlier run
  // in the same pass has just checked is no longer due.
  const now = new Date();
  return rows
    .filter((source) => isAutomated(source.connector) && isDue(source, now))
    .map((source) => source.id);
}

async function runFor(
  organizationId: string | null,
  scope: string[] | "supranational",
  options: ScheduledMonitoringOptions,
): Promise<ScheduledRunSummary> {
  try {
    const sourceIds = await dueSourceIds(scope);
    // Never call the check with an empty list: no list means "every source".
    if (sourceIds.length === 0) return { organizationId, status: "nothing_due", sourcesDue: 0 };

    const outcome = await (options.runCheck ?? runMonitoringCheck)({
      triggeredBy: SCHEDULER,
      organizationId: organizationId ?? undefined,
      sourceIds,
      liveConnectors: options.liveConnectors,
      fetchImpl: options.fetchImpl,
      retryDelayMs: options.retryDelayMs,
    });

    if (organizationId) {
      await recordAudit({
        organizationId,
        actorLabel: SYSTEM_ACTOR.label,
        actorRole: SYSTEM_ACTOR.role,
        action: "Ran scheduled monitoring check",
        entityType: "regulatory_source",
        entityId: outcome.runId,
        summary: `${outcome.sourcesChecked} sources checked`,
        metadata: {
          triggeredBy: SCHEDULER,
          changesFound: outcome.changesFound,
          issuesCreated: outcome.issuesCreated,
          sourcesFailed: outcome.sourcesFailed,
          sourcesManual: outcome.sourcesManual,
        },
      });
    }

    return {
      organizationId,
      status: "completed",
      runId: outcome.runId,
      sourcesDue: sourceIds.length,
      sourcesChecked: outcome.sourcesChecked,
      sourcesFailed: outcome.sourcesFailed,
      sourcesManual: outcome.sourcesManual,
      sourcesSkipped: outcome.sourcesSkipped,
      changesFound: outcome.changesFound,
      issuesCreated: outcome.issuesCreated,
    };
  } catch (error) {
    // One organisation failing must not stop the others. Failures of individual
    // sources are already recorded on the source and the run by the check.
    logger.error("monitor.scheduled_run_failed", {
      organizationId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return { organizationId, status: "failed", sourcesDue: 0 };
  }
}

/** One scheduled pass over every monitored organisation, then the EU-level sources. */
export async function runScheduledMonitoring(
  options: ScheduledMonitoringOptions = {},
): Promise<ScheduledRunSummary[]> {
  const organizations = await monitoredOrganizations();
  const results: ScheduledRunSummary[] = [];
  for (const { organizationId, countries } of organizations) {
    results.push(await runFor(organizationId, countries, options));
  }
  // EU-level records are never assessed against a contract; they are worth
  // fetching only while someone is being monitored at all.
  if (organizations.length > 0) results.push(await runFor(null, "supranational", options));
  return results;
}

/* ------------------------------------------------------------ HTTP trigger --- */

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Compares `Authorization: Bearer <secret>` in constant time. */
export function triggerSecretMatches(header: string | null, secret: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header?.trim() ?? "");
  const supplied = match?.[1]?.trim() ?? "";
  // Hashing first makes both sides the same length, so the comparison time
  // reveals neither the secret's length nor how much of it matched.
  return timingSafeEqual(digest(supplied), digest(secret)) && supplied.length > 0;
}

export interface TriggerConfig {
  /** MONITOR_TRIGGER_SECRET; unset (or too short) means the endpoint is off. */
  secret: string | undefined;
  /** Rate-limit key for the caller, normally its IP address. */
  clientKey: string;
  run?: ScheduledMonitoringOptions | undefined;
  /** Replaced in tests. */
  bootstrap?: (() => Promise<void>) | undefined;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

let passInFlight = false;

/** POST /api/monitoring/run */
export async function handleMonitorTriggerRequest(
  request: Request,
  config: TriggerConfig,
): Promise<Response> {
  try {
    // Counted before the secret is looked at, so guessing is rate-limited too.
    enforceRateLimit(RATE_LIMITS.monitorTriggerAttempt, config.clientKey);

    if (!config.secret || config.secret.length < MIN_TRIGGER_SECRET_LENGTH) {
      logger.warn("monitor.trigger_not_configured", {
        reason: config.secret
          ? "MONITOR_TRIGGER_SECRET is too short"
          : "MONITOR_TRIGGER_SECRET is not set",
      });
      return json(503, {
        error: "not_configured",
        message: "Scheduled monitoring is not enabled on this server.",
      });
    }
    if (!triggerSecretMatches(request.headers.get("authorization"), config.secret)) {
      logger.warn("monitor.trigger_rejected");
      return json(401, { error: "unauthenticated", message: "Invalid or missing credentials." });
    }

    enforceRateLimit(RATE_LIMITS.scheduledMonitoring, "all");
    if (passInFlight) {
      return json(409, { error: "already_running", message: "A scheduled pass is in progress." });
    }

    passInFlight = true;
    try {
      await (config.bootstrap ?? ensureBootstrapped)();
      const runs = await runScheduledMonitoring(config.run);
      logger.info("monitor.scheduled_pass", {
        runs: runs.length,
        failed: runs.filter((run) => run.status === "failed").length,
      });
      return json(200, { ok: true, runs });
    } finally {
      passInFlight = false;
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "rate_limited") {
      const retryAfter = String(error.details?.["retryAfterSeconds"] ?? 60);
      return json(
        429,
        { error: "rate_limited", message: error.message },
        { "retry-after": retryAfter },
      );
    }
    logger.error("monitor.trigger_failed", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return json(500, { error: "internal", message: "The monitoring pass could not run." });
  }
}
