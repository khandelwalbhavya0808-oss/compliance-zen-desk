/**
 * Monitoring: provision records load once, live sources are snapshotted and
 * deduplicated, and a failed check is recorded as a failure — never as "nothing
 * changed". Network access is replaced by an injected fetch.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { bootstrapJurisdictions, runMonitoringCheck } from "@/server/compliance/monitor";
import { getConnector, SourceCheckError } from "@/server/compliance/connectors";
import { assessChange } from "@/server/compliance/applicability";

async function sourceId(name: string): Promise<string> {
  const row = await getDb().get<{ id: string }>(
    "SELECT id FROM regulatory_sources WHERE source_name = ?",
    [name],
  );
  if (!row) throw new Error(`source ${name} missing`);
  return row.id;
}

async function source(name: string) {
  return await getDb().get<{
    last_status: string | null;
    last_checked_at: string | null;
    last_success_at: string | null;
    last_error: string | null;
    last_change_at: string | null;
  }>(
    "SELECT last_status, last_checked_at, last_success_at, last_error, last_change_at FROM regulatory_sources WHERE source_name = ?",
    [name],
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const GOVUK = "GOV.UK employment guidance";
const FEDREG = "Federal Register — Wage and Hour Division";
const ECFR = "eCFR — Title 29 (Labor)";

/** A GOV.UK fake whose public_updated_at can be changed between runs. */
function govukFetch(marker: () => string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith("https://www.gov.uk/api/content/")) throw new Error(`unexpected ${url}`);
    const path = url.replace("https://www.gov.uk/api/content", "");
    return jsonResponse({ title: `Page ${path}`, public_updated_at: marker() });
  }) as typeof fetch;
}

beforeAll(async () => {
  await bootstrapJurisdictions();
});

describe("source registry", () => {
  it("stores full metadata for every new source", async () => {
    const rows = await getDb().all<Record<string, string | null>>(
      `SELECT source_name, jurisdiction_level, authority_type, legal_categories, retrieval_method,
              monitoring_status, verification_status
       FROM regulatory_sources WHERE country_code IN ('IN', 'US', 'GB')`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const row of rows) {
      expect(row["jurisdiction_level"], row["source_name"] ?? "").toBeTruthy();
      expect(row["authority_type"], row["source_name"] ?? "").toBeTruthy();
      expect(JSON.parse(row["legal_categories"] ?? "[]").length).toBeGreaterThan(0);
      expect(["api", "manual"]).toContain(row["retrieval_method"]);
      expect(["automated", "manual"]).toContain(row["monitoring_status"]);
      expect(row["verification_status"]).toBeTruthy();
    }
  });

  it("is idempotent", async () => {
    const before = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM regulatory_sources",
    );
    await bootstrapJurisdictions();
    await bootstrapJurisdictions();
    const after = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM regulatory_sources",
    );
    expect(after?.count).toBe(before?.count);
  });
});

describe("provision records", () => {
  it("load once as verified, in-force records and never duplicate", async () => {
    const first = await runMonitoringCheck({ silent: true, liveConnectors: false });
    const baselines = await getDb().all<{ verification_status: string; provision: string | null }>(
      "SELECT verification_status, provision FROM regulatory_changes WHERE change_kind = 'baseline'",
    );
    expect(baselines.length).toBe(7);
    expect(baselines.every((b) => b.verification_status === "verified" && b.provision)).toBe(true);
    expect(first.changesFound).toBeGreaterThanOrEqual(7);

    const second = await runMonitoringCheck({ silent: true, liveConnectors: false });
    expect(
      (
        await getDb().get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM regulatory_changes WHERE change_kind = 'baseline'",
        )
      )?.count,
    ).toBe(7);
    expect(second.changesFound).toBe(0);
  });

  it("skips live sources when live connectors are off, without touching their status", async () => {
    expect((await source(GOVUK))?.last_status).toBeNull();
    expect((await source(GOVUK))?.last_checked_at).toBeNull();
  });

  it("records manual sources as needing manual review, not as checked", async () => {
    const legislation = await source("legislation.gov.uk");
    expect(legislation?.last_status).toBe("manual_review");
    expect(legislation?.last_checked_at).toBeNull();
    expect(legislation?.last_success_at).toBeNull();
  });
});

describe("failed checks", () => {
  it("are recorded as failures and leave the last success untouched", async () => {
    const failing = (async () => {
      throw new Error("connect ETIMEDOUT");
    }) as typeof fetch;

    const outcome = await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: failing,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect(outcome.sourcesChecked).toBe(0);
    expect((await source(GOVUK))?.last_status).toBe("error");
    expect((await source(GOVUK))?.last_error).toMatch(/ETIMEDOUT/);
    expect((await source(GOVUK))?.last_success_at).toBeNull();

    const run = await getDb().get<{ status: string; sources_failed: number; error: string }>(
      "SELECT status, sources_failed, error FROM monitoring_runs WHERE id = ?",
      [outcome.runId],
    );
    expect(run?.status).toBe("completed_with_errors");
    expect(run?.sources_failed).toBe(1);
    expect(run?.error).toMatch(/GOV\.UK/);

    const check = await getDb().get<{ outcome: string; error: string }>(
      "SELECT outcome, error FROM source_checks WHERE run_id = ?",
      [outcome.runId],
    );
    expect(check?.outcome).toBe("error");
  });

  it("treat an HTTP error status as a failure", async () => {
    await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: (async () => jsonResponse({ error: "busy" }, 503)) as typeof fetch,
    });
    expect((await source(GOVUK))?.last_status).toBe("error");
    expect((await source(GOVUK))?.last_error).toMatch(/503/);
  });

  it("never let a later failure overwrite the last successful check", async () => {
    await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: govukFetch(() => "2024-01-01T00:00:00+00:00"),
    });
    const success = (await source(GOVUK))?.last_success_at;
    expect((await source(GOVUK))?.last_status).toBe("ok");
    expect(success).toBeTruthy();

    await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as typeof fetch,
    });
    expect((await source(GOVUK))?.last_status).toBe("error");
    expect((await source(GOVUK))?.last_success_at).toBe(success);
  });

  it("make the generic JSON connector throw instead of returning nothing", async () => {
    await expect(
      getConnector("http_json").check(
        {
          id: "src_x",
          country_code: "GB",
          source_name: "Feed",
          source_url: "https://feed.example/entries.json",
          source_type: "curated",
          connector: "http_json",
          last_checked_at: null,
        },
        {
          today: "2026-10-12",
          fetch: (async () => jsonResponse({}, 500)) as typeof fetch,
          previousMarker: () => undefined,
        },
      ),
    ).rejects.toBeInstanceOf(SourceCheckError);
  });
});

describe("GOV.UK snapshots", () => {
  it("raise a change only when public_updated_at moves, and only once", async () => {
    // The first successful run above recorded the snapshot; same marker = no change.
    const unchanged = await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: govukFetch(() => "2024-01-01T00:00:00+00:00"),
    });
    expect(unchanged.changesFound).toBe(0);

    const updated = await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: govukFetch(() => "2026-10-01T09:00:00+01:00"),
    });
    expect(updated.changesFound).toBe(6);
    expect(updated.issuesCreated).toBe(0);
    expect((await source(GOVUK))?.last_change_at).toBeTruthy();

    const rows = await getDb().all<{
      change_kind: string;
      verification_status: string;
      rule_key: string | null;
    }>(
      "SELECT change_kind, verification_status, rule_key FROM regulatory_changes WHERE external_id LIKE 'govuk:%'",
    );
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.change_kind === "guidance_update")).toBe(true);
    expect(rows.every((r) => r.verification_status === "retrieved" && r.rule_key === null)).toBe(
      true,
    );

    const again = await runMonitoringCheck({
      sourceIds: [await sourceId(GOVUK)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: govukFetch(() => "2026-10-01T09:00:00+01:00"),
    });
    expect(again.changesFound).toBe(0);
  });
});

describe("Federal Register", () => {
  const today = new Date().toISOString().slice(0, 10);
  const recent = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);

  const fake = (async () =>
    jsonResponse({
      results: [
        {
          document_number: "2099-00001",
          citation: "99 FR 1000",
          title: "Sample rule",
          type: "Rule",
          publication_date: recent,
          effective_on: null,
          html_url: "https://www.federalregister.gov/documents/sample",
        },
        {
          document_number: "2001-00002",
          citation: "66 FR 2000",
          title: "Old notice",
          type: "Notice",
          publication_date: "2001-05-01",
          effective_on: null,
          html_url: "https://www.federalregister.gov/documents/old",
        },
      ],
    })) as typeof fetch;

  it("raises recent documents as retrieved records, snapshots old ones, and deduplicates", async () => {
    const first = await runMonitoringCheck({
      sourceIds: [await sourceId(FEDREG)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(first.changesFound).toBe(1);
    const change = await getDb().get<{
      change_kind: string;
      verification_status: string;
      provision: string;
      effective_date_known: number;
    }>(
      "SELECT change_kind, verification_status, provision, effective_date_known FROM regulatory_changes WHERE external_id = 'fr:2099-00001'",
    );
    expect(change).toEqual({
      change_kind: "amendment",
      verification_status: "retrieved",
      provision: "99 FR 1000",
      effective_date_known: 0,
    });
    expect(
      (
        await getDb().get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM source_documents WHERE source_id = ?",
          [await sourceId(FEDREG)],
        )
      )?.count,
    ).toBe(2);

    const second = await runMonitoringCheck({
      sourceIds: [await sourceId(FEDREG)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(second.changesFound).toBe(0);
    expect(today).toBeTruthy();
  });
});

describe("eCFR", () => {
  const fake = (marker: string) =>
    (async () =>
      jsonResponse({
        titles: [{ number: 29, name: "Labor", latest_amended_on: marker }],
      })) as typeof fetch;

  it("records the first observation as a snapshot and raises only a later amendment", async () => {
    const first = await runMonitoringCheck({
      sourceIds: [await sourceId(ECFR)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake("2026-10-06"),
    });
    expect(first.changesFound).toBe(0);

    const second = await runMonitoringCheck({
      sourceIds: [await sourceId(ECFR)],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake("2026-11-02"),
    });
    expect(second.changesFound).toBe(1);
    expect(
      (
        await getDb().get<{ change_kind: string }>(
          "SELECT change_kind FROM regulatory_changes WHERE external_id = 'ecfr:title-29:2026-11-02'",
        )
      )?.change_kind,
    ).toBe("amendment");
  });
});

describe("unverified records", () => {
  it("never open issues on their own, even when tagged with a rule", async () => {
    const id = (
      await getDb().get<{ id: string }>(
        "SELECT id FROM regulatory_changes WHERE external_id = 'fr:2099-00001'",
      )
    )?.id;
    await getDb().run(
      "UPDATE regulatory_changes SET rule_key = 'us.flsa.overtime-exemption' WHERE id = ?",
      [id ?? ""],
    );
    const result = await assessChange(id ?? "");
    expect(result.issuesCreated).toBe(0);
    expect(result.contractsScanned).toBe(0);
  });
});
