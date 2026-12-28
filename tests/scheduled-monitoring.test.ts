/**
 * Scheduled monitoring: POST /api/monitoring/run lets an external scheduler run
 * the monitoring pipeline without a user session. The endpoint is inert until
 * MONITOR_TRIGGER_SECRET is set, checks the secret in constant time, is rate
 * limited, runs each monitored organisation separately, and checks a source
 * only once it is due.
 *
 * No test reaches the network: every pass gets a fetch that refuses all calls,
 * so live sources fail exactly as an unreachable source would.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getDb } from "@/server/db/driver";
import { newId } from "@/server/core/ids";
import { ensureBootstrapped } from "@/server/bootstrap";
import { runMonitoringCheck } from "@/server/compliance/monitor";
import { isMonitored } from "@/server/compliance/registry";
import {
  DEFAULT_CHECK_INTERVAL_HOURS,
  handleMonitorTriggerRequest,
  isDue,
  type ScheduledMonitoringOptions,
  type ScheduledRunSummary,
} from "@/server/compliance/scheduler";

const SECRET = "test-trigger-secret-0123456789abcdef0123456789";

const orgs = { germany: "", britain: "", unmonitored: "" };
let fetchCalls: string[] = [];
let clientCounter = 0;

const offlineFetch = (async (input: RequestInfo | URL) => {
  fetchCalls.push(String(input));
  throw new TypeError("fetch failed: network disabled in tests");
}) as typeof fetch;

function runOptions(extra: ScheduledMonitoringOptions = {}): ScheduledMonitoringOptions {
  return { fetchImpl: offlineFetch, retryDelayMs: 0, ...extra };
}

function post(authorization?: string): Request {
  return new Request("http://localhost/api/monitoring/run", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

/** A fresh rate-limit key per test, so tests never share a bucket. */
function client(): string {
  clientCounter += 1;
  return `client-${clientCounter}`;
}

async function trigger(
  authorization: string | undefined,
  config: {
    secret?: string | undefined;
    clientKey?: string;
    run?: ScheduledMonitoringOptions;
  } = {},
): Promise<Response> {
  return handleMonitorTriggerRequest(post(authorization), {
    secret: "secret" in config ? config.secret : SECRET,
    clientKey: config.clientKey ?? client(),
    run: config.run ?? runOptions(),
  });
}

async function runCount(): Promise<number> {
  return (await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM monitoring_runs"))?.n ?? 0;
}

async function sourceId(country: string, connector: string): Promise<string> {
  const row = await getDb().get<{ id: string }>(
    "SELECT id FROM regulatory_sources WHERE country_code = ? AND connector = ? ORDER BY id LIMIT 1",
    [country, connector],
  );
  if (!row) throw new Error(`no ${connector} source for ${country}`);
  return row.id;
}

async function checkedSources(runId: string) {
  return getDb().all<{
    source_id: string;
    country_code: string;
    connector: string;
    outcome: string;
  }>(
    `SELECT sc.source_id, rs.country_code, rs.connector, sc.outcome
     FROM source_checks sc JOIN regulatory_sources rs ON rs.id = sc.source_id
     WHERE sc.run_id = ? ORDER BY rs.connector`,
    [runId],
  );
}

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

async function createOrganization(name: string, countries: string[]): Promise<string> {
  const db = getDb();
  const id = newId("org");
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, 'trial', 0, ?, ?)`,
    [id, name, id, now, now],
  );
  for (const country of countries) {
    await db.run(
      `INSERT INTO employees (id, organization_id, name, job_title, country_code, employment_type,
                              status, created_at, updated_at)
       VALUES (?, ?, ?, 'Engineer', ?, 'full_time', 'active', ?, ?)`,
      [newId("emp"), id, `${name} ${country}`, country, now, now],
    );
  }
  return id;
}

beforeAll(async () => {
  await ensureBootstrapped();
  // Preconditions the expectations below rely on.
  expect(isMonitored("DE")).toBe(true);
  expect(isMonitored("GB")).toBe(true);
  expect(isMonitored("AT")).toBe(false);

  orgs.germany = await createOrganization("Berlin GmbH", ["DE"]);
  orgs.britain = await createOrganization("London Ltd", ["GB"]);
  orgs.unmonitored = await createOrganization("Wien GmbH", ["AT"]);
});

beforeEach(async () => {
  fetchCalls = [];
  // Every source starts the test never checked, so all automated sources are due.
  await getDb().run(
    "UPDATE regulatory_sources SET last_checked_at = NULL, last_status = NULL, last_error = NULL",
  );
});

describe("POST /api/monitoring/run — authentication", () => {
  it("rejects every request while MONITOR_TRIGGER_SECRET is unset", async () => {
    const before = await runCount();

    const unset = await trigger(`Bearer ${SECRET}`, { secret: undefined });
    expect(unset.status).toBe(503);
    expect(await unset.json()).toMatchObject({ error: "not_configured" });

    const empty = await trigger("Bearer ", { secret: "" });
    expect(empty.status).toBe(503);

    // A weak secret counts as not configured.
    const short = await trigger("Bearer short-secret", { secret: "short-secret" });
    expect(short.status).toBe(503);

    expect(await runCount()).toBe(before);
    expect(fetchCalls).toEqual([]);
  });

  it("rejects a missing or wrong secret", async () => {
    const before = await runCount();
    for (const header of [
      undefined,
      "",
      "Bearer",
      "Bearer wrong-secret",
      `Bearer ${SECRET}x`,
      `Bearer ${SECRET.slice(0, -1)}`,
      SECRET, // without the Bearer scheme
      `Basic ${SECRET}`,
    ]) {
      const response = await trigger(header);
      expect(response.status, String(header)).toBe(401);
      expect(await response.json()).toMatchObject({ error: "unauthenticated" });
    }
    expect(await runCount()).toBe(before);
    expect(fetchCalls).toEqual([]);
  });
});

describe("POST /api/monitoring/run — a scheduled pass", () => {
  it("runs each monitored organisation and records runs attributed to the scheduler", async () => {
    const before = await runCount();
    const response = await trigger(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; runs: ScheduledRunSummary[] };
    expect(body.ok).toBe(true);

    const byOrg = new Map(body.runs.map((run) => [run.organizationId, run]));
    // One run per monitored organisation, plus the shared EU-level run.
    expect([...byOrg.keys()].sort()).toEqual([orgs.germany, orgs.britain, null].sort());
    expect(byOrg.has(orgs.unmonitored)).toBe(false);
    for (const run of body.runs) expect(run.status).toBe("completed");

    const rows = await getDb().all<{
      id: string;
      organization_id: string | null;
      triggered_by: string;
      status: string;
      sources_failed: number;
      error: string | null;
    }>(
      `SELECT id, organization_id, triggered_by, status, sources_failed, error
       FROM monitoring_runs ORDER BY started_at DESC LIMIT 3`,
    );
    expect(await runCount()).toBe(before + 3);
    for (const row of rows) {
      expect(row.triggered_by).toBe("scheduler");
      // The network is refused, so every source fails — and is recorded as a
      // failure, exactly as on the manual path, never as "nothing changed".
      expect(row.status).toBe("completed_with_errors");
      expect(row.sources_failed).toBeGreaterThan(0);
      expect(row.error).toContain("network disabled in tests");
    }
    expect(rows.map((row) => row.organization_id).sort()).toEqual(
      [orgs.germany, orgs.britain, null].sort(),
    );

    // Only that organisation's jurisdictions, and only automated connectors:
    // no manual sources and never the illustrative sample feeds.
    const german = await checkedSources(byOrg.get(orgs.germany)?.runId ?? "");
    expect(german.map((check) => check.connector)).toEqual(["gii_xml", "rss_feed"]);
    expect(german.every((check) => check.country_code === "DE" && check.outcome === "error")).toBe(
      true,
    );
    const british = await checkedSources(byOrg.get(orgs.britain)?.runId ?? "");
    expect(british.map((check) => check.connector)).toEqual(["govuk_content_api"]);
    const shared = await checkedSources(byOrg.get(null)?.runId ?? "");
    expect(shared.map((check) => check.connector)).toEqual(["eurlex_cellar"]);

    const gii = await getDb().get<{ last_status: string; last_error: string | null }>(
      "SELECT last_status, last_error FROM regulatory_sources WHERE id = ?",
      [await sourceId("DE", "gii_xml")],
    );
    expect(gii?.last_status).toBe("error");
    expect(gii?.last_error).toContain("network disabled in tests");

    const audit = await getDb().get<{ actor_label: string; user_id: string | null }>(
      `SELECT actor_label, user_id FROM audit_logs
       WHERE organization_id = ? AND action = 'Ran scheduled monitoring check'`,
      [orgs.germany],
    );
    expect(audit?.actor_label).toBe("Compliance engine");
    expect(audit?.user_id).toBeNull();
    expect(fetchCalls.length).toBeGreaterThan(0);
  });

  it("skips a source that is not yet due", async () => {
    const db = getDb();
    const gii = await sourceId("DE", "gii_xml");
    const rss = await sourceId("DE", "rss_feed");
    const govuk = await sourceId("GB", "govuk_content_api");
    // gii_xml: checked an hour ago, interval 24 h — not due.
    await db.run("UPDATE regulatory_sources SET last_checked_at = ? WHERE id = ?", [
      hoursAgo(1),
      gii,
    ]);
    // rss_feed: checked 25 hours ago — due.
    await db.run("UPDATE regulatory_sources SET last_checked_at = ? WHERE id = ?", [
      hoursAgo(25),
      rss,
    ]);
    // GOV.UK has no interval in the registry, so the daily default applies.
    await db.run("UPDATE regulatory_sources SET last_checked_at = ? WHERE id = ?", [
      hoursAgo(DEFAULT_CHECK_INTERVAL_HOURS - 1),
      govuk,
    ]);

    const before = await runCount();
    const response = await trigger(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    const { runs } = (await response.json()) as { runs: ScheduledRunSummary[] };
    const byOrg = new Map(runs.map((run) => [run.organizationId, run]));

    const german = byOrg.get(orgs.germany);
    expect(german?.status).toBe("completed");
    expect(german?.sourcesDue).toBe(1);
    const checked = await checkedSources(german?.runId ?? "");
    expect(checked.map((check) => check.source_id)).toEqual([rss]);

    // Nothing was due for the British organisation, so no run was started for it.
    expect(byOrg.get(orgs.britain)).toMatchObject({ status: "nothing_due", sourcesDue: 0 });
    expect(await runCount()).toBe(before + 2); // Germany + EU
    expect(fetchCalls.some((url) => url.includes("gov.uk"))).toBe(false);
  });

  it("checks a shared source once per interval, not once per organisation", async () => {
    const second = await createOrganization("Munich AG", ["DE"]);
    try {
      const response = await trigger(`Bearer ${SECRET}`);
      const { runs } = (await response.json()) as { runs: ScheduledRunSummary[] };
      const german = runs.filter(
        (run) => run.organizationId === orgs.germany || run.organizationId === second,
      );
      expect(german.map((run) => run.status).sort()).toEqual(["completed", "nothing_due"]);
    } finally {
      await getDb().run("DELETE FROM employees WHERE organization_id = ?", [second]);
    }
  });

  it("keeps going when one organisation fails", async () => {
    const response = await trigger(`Bearer ${SECRET}`, {
      run: runOptions({
        runCheck: async (options) => {
          if (options.organizationId === orgs.germany) throw new Error("database hiccup");
          return runMonitoringCheck(options);
        },
      }),
    });
    expect(response.status).toBe(200);
    const { runs } = (await response.json()) as { runs: ScheduledRunSummary[] };
    const byOrg = new Map(runs.map((run) => [run.organizationId, run]));
    expect(byOrg.get(orgs.germany)?.status).toBe("failed");
    expect(byOrg.get(orgs.britain)?.status).toBe("completed");
    expect(byOrg.get(null)?.status).toBe("completed");
  });
});

describe("POST /api/monitoring/run — abuse protection", () => {
  it("rate-limits each caller, counting rejected attempts", async () => {
    const caller = client();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await trigger("Bearer wrong", { clientKey: caller })).status).toBe(401);
    }
    const limited = await trigger("Bearer wrong", { clientKey: caller });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    // Once limited, even the right secret waits.
    expect((await trigger(`Bearer ${SECRET}`, { clientKey: caller })).status).toBe(429);
    expect(fetchCalls).toEqual([]);
  });

  it("refuses a second pass while one is running", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = handleMonitorTriggerRequest(post(`Bearer ${SECRET}`), {
      secret: SECRET,
      clientKey: client(),
      run: runOptions(),
      bootstrap: () => gate,
    });
    const second = await trigger(`Bearer ${SECRET}`);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });
});

describe("due-ness", () => {
  const now = new Date("2026-12-14T12:00:00Z");

  it("is due when never checked or after the interval", () => {
    expect(isDue({ check_interval_hours: 24, last_checked_at: null }, now)).toBe(true);
    expect(isDue({ check_interval_hours: 24, last_checked_at: "2026-12-13T12:00:00Z" }, now)).toBe(
      true,
    );
    expect(isDue({ check_interval_hours: 24, last_checked_at: "2026-12-13T12:00:01Z" }, now)).toBe(
      false,
    );
    expect(isDue({ check_interval_hours: 6, last_checked_at: "2026-12-14T06:00:00Z" }, now)).toBe(
      true,
    );
  });

  it("uses the daily default when the registry gives no interval", () => {
    expect(
      isDue({ check_interval_hours: null, last_checked_at: "2026-12-14T00:00:00Z" }, now),
    ).toBe(false);
    expect(
      isDue({ check_interval_hours: null, last_checked_at: "2026-12-13T11:00:00Z" }, now),
    ).toBe(true);
  });
});

describe("configuration", () => {
  const saved = process.env["MONITOR_TRIGGER_SECRET"];
  afterEach(() => {
    if (saved === undefined) delete process.env["MONITOR_TRIGGER_SECRET"];
    else process.env["MONITOR_TRIGGER_SECRET"] = saved;
    vi.resetModules();
  });

  it("reads the secret from MONITOR_TRIGGER_SECRET, unset by default", async () => {
    delete process.env["MONITOR_TRIGGER_SECRET"];
    vi.resetModules();
    expect((await import("@/server/core/env")).env.monitorTriggerSecret).toBeUndefined();

    process.env["MONITOR_TRIGGER_SECRET"] = SECRET;
    vi.resetModules();
    expect((await import("@/server/core/env")).env.monitorTriggerSecret).toBe(SECRET);
  });
});
