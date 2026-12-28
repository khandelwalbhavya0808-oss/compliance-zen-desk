/**
 * European source registry: what is registered, how it is classified, how each
 * new connector reads its official source, and what happens when it cannot.
 * Network access is replaced by an injected fetch.
 */
import { deflateRawSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";

import { getDb } from "@/server/db/driver";
import { bootstrapJurisdictions, runMonitoringCheck } from "@/server/compliance/monitor";
import { getConnector, readFirstZipEntry, type SourceRecord } from "@/server/compliance/connectors";
import {
  isOfficialHost,
  isOfficialUrl,
  OFFICIAL_DOMAINS,
} from "@/server/compliance/official-domains";
import {
  COUNTRY_DIRECTORY,
  JURISDICTION_PACKS,
  getPack,
  getRule,
  isMonitored,
} from "@/server/compliance/registry";
import { assessChange } from "@/server/compliance/applicability";
import { deriveSourceStatus, listSources } from "@/server/domain/regulatory";
import { createEmployee } from "@/server/domain/employees";
import { assessmentGap } from "@/server/domain/contracts";

/* ------------------------------------------------------------ helpers --- */

async function sourceRecord(key: string): Promise<SourceRecord> {
  const row = await getDb().get<SourceRecord>(
    `SELECT id, country_code, source_name, source_url, source_type, connector, last_checked_at
     FROM regulatory_sources WHERE source_key = ?`,
    [key],
  );
  if (!row) throw new Error(`source ${key} missing`);
  return row;
}

async function sourceState(key: string) {
  return await getDb().get<{
    last_status: string | null;
    last_error: string | null;
    last_success_at: string | null;
  }>(
    "SELECT last_status, last_error, last_success_at FROM regulatory_sources WHERE source_key = ?",
    [key],
  );
}

function respond(
  body: string | Uint8Array<ArrayBuffer>,
  init: { status?: number; url?: string; type?: string } = {},
) {
  const response = new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": init.type ?? "application/json" },
  });
  if (init.url) Object.defineProperty(response, "url", { value: init.url });
  return response;
}

/** Builds a one-file ZIP archive the way gesetze-im-internet.de serves them. */
function zip(name: string, content: string): Uint8Array<ArrayBuffer> {
  const data = deflateRawSync(Buffer.from(content, "utf8"));
  const nameBytes = Buffer.from(name, "utf8");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  const centralOffset = local.length + nameBytes.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBytes.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  return new Uint8Array(Buffer.concat([local, nameBytes, data, central, nameBytes, end]));
}

function giiXml(abbreviation: string, status: string): string {
  return `<?xml version="1.0" encoding="UTF-8" ?><dokumente builddate="20260506174759" doknr="BJNR0001"><norm><metadaten><jurabk>${abbreviation}</jurabk><ausfertigung-datum manuell="ja">1994-06-06</ausfertigung-datum><langue>${abbreviation} long title</langue><standangabe checked="ja"><standtyp>Stand</standtyp><standkommentar>${status}</standkommentar></standangabe></metadaten></norm></dokumente>`;
}

const TODAY = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  await bootstrapJurisdictions();
});

/* ----------------------------------------------------------- registry --- */

describe("source registry", () => {
  const PRIORITY: Record<string, string[]> = {
    DE: ["de-gesetze-im-internet", "de-bgbl-feed", "de-bmas"],
    ES: ["es-boe-consolidada", "es-boe-feed", "es-mites", "es-seg-social"],
    FR: ["fr-legifrance-official", "fr-travail-emploi", "fr-code-travail-numerique"],
    IE: ["ie-statute-book", "ie-revised-acts", "ie-wrc", "ie-dete", "ie-gov"],
    NL: ["nl-wettenbank", "nl-officiele-bekendmakingen", "nl-szw", "nl-government"],
    EU: ["eu-cellar", "eu-dg-empl"],
  };

  it.each(Object.entries(PRIORITY))(
    "%s has its official sources registered",
    async (country, keys) => {
      for (const key of keys) {
        const row = await getDb().get<{ country_code: string; language: string | null }>(
          "SELECT country_code, language FROM regulatory_sources WHERE source_key = ?",
          [key],
        );
        expect(row?.country_code, key).toBe(country);
        expect(row?.language, key).toBeTruthy();
      }
    },
  );

  it("keeps the original sample feeds and the India, US and UK sources intact", async () => {
    for (const key of [
      "de-bgbl",
      "es-boe",
      "fr-legifrance",
      "nl-staatsblad",
      "ie-irishstatutebook",
    ]) {
      const row = await getDb().get<{ connector: string; monitoring_status: string }>(
        "SELECT connector, monitoring_status FROM regulatory_sources WHERE source_key = ?",
        [key],
      );
      expect(row?.connector, key).toBe("static_feed");
      expect(row?.monitoring_status, key).toBe("sample_feed");
    }
    const counts = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM regulatory_sources WHERE country_code IN ('IN', 'US', 'GB')",
    );
    const expected = ["IN", "US", "GB"].reduce(
      (total, code) => total + (getPack(code)?.sources.length ?? 0),
      0,
    );
    expect(expected).toBe(24);
    expect(counts?.count).toBe(expected);
  });

  it("covers every supported European country that had no sources", () => {
    for (const code of ["AT", "BE", "CZ", "DK", "FI", "IT", "PL", "PT", "SE"]) {
      expect(getPack(code)?.sources.length, code).toBeGreaterThanOrEqual(2);
    }
  });

  it("never creates duplicates: unique keys, one record per official URL, idempotent bootstrap", async () => {
    const keys = JURISDICTION_PACKS.flatMap((pack) => pack.sources.map((source) => source.key));
    expect(new Set(keys).size).toBe(keys.length);

    const official = JURISDICTION_PACKS.flatMap((pack) =>
      pack.sources
        .filter((source) => source.connector !== "static_feed")
        .map((source) => source.sourceUrl),
    );
    expect(new Set(official).size).toBe(official.length);

    const before = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM regulatory_sources",
    );
    await bootstrapJurisdictions();
    await bootstrapJurisdictions();
    const after = await getDb().get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM regulatory_sources",
    );
    expect(after?.count).toBe(before?.count);
    expect(after?.count).toBe(keys.length);
  });

  it("puts every source on a verified official domain for its jurisdiction", () => {
    for (const pack of JURISDICTION_PACKS) {
      expect(OFFICIAL_DOMAINS[pack.countryCode], pack.countryCode).toBeDefined();
      for (const source of pack.sources) {
        expect(isOfficialUrl(pack.countryCode, source.sourceUrl), source.sourceUrl).toBe(true);
      }
    }
  });

  it("matches official domains on boundaries, not on look-alike words", () => {
    expect(isOfficialHost("GB", "www.legislation.gov.uk")).toBe(true);
    expect(isOfficialHost("GB", "gov.uk.example.com")).toBe(false);
    expect(isOfficialHost("ES", "boe.es-official.net")).toBe(false);
    expect(isOfficialHost("ES", "notboe.es")).toBe(false);
    expect(isOfficialHost("DE", "www.gesetze-im-internet.de")).toBe(true);
    expect(isOfficialUrl("DE", "http://www.gesetze-im-internet.de/")).toBe(false);
  });

  it("classifies sources: every API source names its tracked instruments, every manual one says why", () => {
    for (const pack of JURISDICTION_PACKS) {
      for (const source of pack.sources) {
        if (source.connector === "static_feed") continue;
        expect(source.authorityType, source.key).toBeTruthy();
        expect(source.legalCategories?.length, source.key).toBeGreaterThan(0);
        expect(source.accessNotes, source.key).toBeTruthy();
        if (
          ["gii_xml", "boe_consolidated", "bwb_manifest", "eurlex_cellar"].includes(
            source.connector,
          )
        ) {
          const documents = source.config?.["documents"] as Array<{ instrumentType: string }>;
          expect(documents.length, source.key).toBeGreaterThan(0);
          for (const doc of documents) expect(doc.instrumentType).toBeTruthy();
        }
      }
    }
  });

  it("links a tracked instrument to a rule only when that rule exists", () => {
    for (const pack of JURISDICTION_PACKS) {
      for (const source of pack.sources) {
        const documents = (source.config?.["documents"] ?? []) as Array<{
          relatedRuleKey?: string;
        }>;
        for (const doc of documents) {
          if (doc.relatedRuleKey)
            expect(getRule(doc.relatedRuleKey), doc.relatedRuleKey).toBeDefined();
        }
      }
    }
  });
});

describe("jurisdiction status", () => {
  it("does not treat registered sources as monitoring", () => {
    for (const code of ["AT", "BE", "CZ", "DK", "FI", "IT", "PL", "PT", "SE", "EU"]) {
      expect(isMonitored(code), code).toBe(false);
    }
    expect(assessmentGap("SE", null)).toMatch(/No rule pack/);
    for (const code of ["DE", "ES", "FR", "IE", "NL", "IN", "US", "GB"]) {
      expect(isMonitored(code), code).toBe(true);
    }
  });

  it("keeps the EU out of the country list and refuses it as a country of employment", async () => {
    expect(COUNTRY_DIRECTORY.some((country) => country.code === "EU")).toBe(false);
    const eu = await getDb().get<{ is_supranational: number; monitoring_enabled: number }>(
      "SELECT is_supranational, monitoring_enabled FROM countries WHERE code = 'EU'",
    );
    expect(eu).toEqual({ is_supranational: 1, monitoring_enabled: 0 });
    await expect(
      createEmployee({
        organizationId: "org_none",
        name: "Test",
        jobTitle: "Test",
        countryCode: "EU",
        entityId: null,
        employmentType: "permanent",
        startDate: null,
      }),
    ).rejects.toThrow(/supported list/);
  });

  it("derives source status from what happened, not from registration", async () => {
    const base = {
      is_active: 1,
      monitoring_status: "automated",
      verification_status: "verified",
      last_status: null,
      last_success_at: null,
    };
    expect(deriveSourceStatus(base)).toBe("verified");
    expect(deriveSourceStatus({ ...base, last_status: "ok", last_success_at: "2026-10-12" })).toBe(
      "monitoring_operational",
    );
    expect(
      deriveSourceStatus({ ...base, last_status: "error", last_success_at: "2026-10-12" }),
    ).toBe("temporarily_unavailable");
    expect(deriveSourceStatus({ ...base, monitoring_status: "manual" })).toBe("manual_review");
    expect(deriveSourceStatus({ ...base, verification_status: "unverified" })).toBe(
      "requires_manual_verification",
    );
    expect(deriveSourceStatus({ ...base, monitoring_status: "sample_feed" })).toBe("sample_feed");
    expect(deriveSourceStatus({ ...base, is_active: 0 })).toBe("inactive");

    const sources = await listSources();
    expect(sources.filter((s) => s.sourceStatus === "monitoring_operational")).toEqual([]);
    expect(sources.find((s) => s.sourceName === "Légifrance")?.availableApi).toMatch(/PISTE/);
  });
});

/* --------------------------------------------------------- connectors --- */

describe("gesetze-im-internet.de", () => {
  it("reads the official status line from the XML archive", () => {
    const xml = giiXml("ArbZG", "Zuletzt geändert durch Art. 52 G v. 23.10.2024 I Nr. 323");
    expect(readFirstZipEntry(zip("BJNR0001.xml", xml))).toBe(xml);
  });

  it("snapshots first, raises only when the status line changes, and ignores archive rebuilds", async () => {
    let status = "Zuletzt geändert durch Art. 52 G v. 23.10.2024 I Nr. 323";
    const fake = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const law = /gesetze-im-internet\.de\/([^/]+)\/xml\.zip/.exec(url)?.[1] ?? "x";
      return respond(zip(`${law}.xml`, giiXml(law.toUpperCase(), status)), {
        type: "application/zip",
      });
    }) as typeof fetch;
    const id = (await sourceRecord("de-gesetze-im-internet")).id;

    const first = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(first.changesFound).toBe(0);
    expect((await sourceState("de-gesetze-im-internet"))?.last_status).toBe("ok");

    const rebuilt = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(rebuilt.changesFound).toBe(0);

    status = "Zuletzt geändert durch Art. 1 G v. 1.9.2026 I Nr. 250";
    const amended = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(amended.changesFound).toBe(7);
    expect(amended.issuesCreated).toBe(0);

    const arbzg = await getDb().get<{
      verification_status: string;
      instrument_type: string;
      related_rule_key: string | null;
      rule_key: string | null;
      provision: string;
    }>(
      `SELECT verification_status, instrument_type, related_rule_key, rule_key, provision
       FROM regulatory_changes WHERE external_id LIKE 'gii:arbzg:%'`,
    );
    expect(arbzg).toEqual({
      verification_status: "retrieved",
      instrument_type: "statute",
      related_rule_key: "de.arbzg.time-recording",
      rule_key: null,
      provision: "ARBZG",
    });
  });
});

describe("BOE consolidated legislation", () => {
  const metadata = (updated: string, id: string) =>
    JSON.stringify({
      status: { code: "200", text: "ok" },
      data: [
        {
          fecha_actualizacion: updated,
          identificador: id,
          rango: { texto: "Ley" },
          numero_oficial: "10/2021",
          titulo: `Title of ${id}`,
          fecha_publicacion: "20210710",
          fecha_vigencia: "20210711",
          estatus_derogacion: "N",
          url_eli: "https://www.boe.es/eli/es/l/2021/07/09/10",
          url_html_consolidada: `https://www.boe.es/buscar/act.php?id=${id}`,
        },
      ],
    });

  it("raises an amendment when the consolidated text's update date moves, once", async () => {
    let updated = "20251220T143951Z";
    const fake = (async (input: RequestInfo | URL) => {
      const id = /id\/([^/]+)\/metadatos/.exec(String(input))?.[1] ?? "";
      return respond(metadata(updated, decodeURIComponent(id)));
    }) as typeof fetch;
    const id = (await sourceRecord("es-boe-consolidada")).id;

    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(0);
    updated = "20261009T094722Z";
    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(3);
    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(0);

    const change = await getDb().get<{
      official_identifier: string;
      publication_date: string;
      source_url: string;
    }>(
      "SELECT official_identifier, publication_date, source_url FROM regulatory_changes WHERE external_id = 'boe:BOE-A-2021-11472:20261009T094722Z'",
    );
    expect(change).toEqual({
      official_identifier: "BOE-A-2021-11472",
      publication_date: "2026-10-09",
      source_url: "https://www.boe.es/buscar/act.php?id=BOE-A-2021-11472",
    });
  });

  it("fails the check when the API returns no record, instead of reporting no change", async () => {
    const fake = (async () =>
      respond(JSON.stringify({ status: { code: "404" }, data: [] }))) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-consolidada")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect((await sourceState("es-boe-consolidada"))?.last_error).toMatch(
      /no consolidated metadata/,
    );
    expect((await sourceState("es-boe-consolidada"))?.last_success_at).toBeTruthy();
  });
});

describe("Dutch Wettenbank", () => {
  const manifest = (id: string, latest: string) =>
    `<?xml version="1.0" encoding="utf-8"?><work label="${id}" _latestItem="${latest}/xml/${id}_${latest}.xml"><metadata><datum_inwerkingtreding>1992-01-01</datum_inwerkingtreding></metadata><expression label="2025-01-01_0"><metadata><datum_inwerkingtreding>2025-01-01</datum_inwerkingtreding></metadata></expression><expression label="${latest}"><metadata><datum_inwerkingtreding>${latest.slice(0, 10)}</datum_inwerkingtreding></metadata></expression></work>`;

  it("records a new consolidated version with its official in-force date", async () => {
    let latest = "2026-07-01_0";
    const fake = (async (input: RequestInfo | URL) => {
      const id = /bwb\/([^/]+)\/manifest/.exec(String(input))?.[1] ?? "";
      return respond(manifest(id, latest), { type: "application/xml" });
    }) as typeof fetch;
    const id = (await sourceRecord("nl-wettenbank")).id;

    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(0);
    latest = "2027-01-01_0";
    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(4);

    const bw7 = await getDb().get<{
      effective_date: string;
      effective_date_known: number;
      related_rule_key: string;
    }>(
      "SELECT effective_date, effective_date_known, related_rule_key FROM regulatory_changes WHERE external_id = 'bwb:BWBR0005290:2027-01-01_0'",
    );
    expect(bw7).toEqual({
      effective_date: "2027-01-01",
      effective_date_known: 1,
      related_rule_key: "nl.bw7-652.probation-limit",
    });
  });
});

describe("EU Publications Office (Cellar)", () => {
  const CELEX = [
    "32003L0088",
    "32019L1152",
    "32019L1158",
    "32022L2041",
    "32023L0970",
    "32024L2831",
    "32016R0679",
  ];
  let corrigenda: Record<string, string[]> = {};
  const fake = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URLSearchParams(String(init?.body ?? "")).get("query") ?? "";
    if (query.includes("?title")) {
      return respond(
        JSON.stringify({
          results: {
            bindings: CELEX.map((celex) => ({
              celex: { value: celex },
              date: { value: "2019-06-20" },
              force: { value: "1" },
              title: { value: `Official title ${celex}` },
            })),
          },
        }),
      );
    }
    return respond(
      JSON.stringify({
        results: {
          bindings: Object.entries(corrigenda).flatMap(([celex, others]) =>
            others.map((other) => ({
              celex: { value: celex },
              other: { value: other },
              otherDate: { value: "2026-09-30" },
            })),
          ),
        },
      }),
    );
  }) as typeof fetch;

  it("records a new corrigendum as an EU-level correction that opens no issue", async () => {
    const id = (await sourceRecord("eu-cellar")).id;
    corrigenda = { "32023L0970": ["32023L0970R(01)"] };
    expect(
      (
        await runMonitoringCheck({
          sourceIds: [id],
          silent: true,
          retryDelayMs: 0,
          fetchImpl: fake,
        })
      ).changesFound,
    ).toBe(0);

    corrigenda = { "32023L0970": ["32023L0970R(01)", "32023L0970R(02)"] };
    const outcome = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(outcome.changesFound).toBe(1);
    expect(outcome.issuesCreated).toBe(0);

    const change = await getDb().get<{
      country_code: string;
      change_kind: string;
      instrument_type: string;
      official_identifier: string;
      related_rule_key: string;
      publication_date: string;
      description: string;
    }>(
      `SELECT country_code, change_kind, instrument_type, official_identifier, related_rule_key, publication_date,
              description FROM regulatory_changes WHERE external_id LIKE 'cellar:32023L0970:%'`,
    );
    expect(change).toMatchObject({
      country_code: "EU",
      change_kind: "correction",
      instrument_type: "eu_corrigendum",
      official_identifier: "32023L0970R(02)",
      related_rule_key: "fr.pay-transparency.reporting",
      publication_date: "2026-09-30",
    });
    expect(change?.description).toMatch(/national implementing law/);
  });

  it("fails the check if a tracked act is missing from the response", async () => {
    const partial = (async () =>
      respond(JSON.stringify({ results: { bindings: [] } }))) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("eu-cellar")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: partial,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect((await sourceState("eu-cellar"))?.last_error).toMatch(/did not return CELEX/);
  });
});

describe("gazette feeds", () => {
  const feed = (items: Array<{ title: string; date: string; subject: string; nr: number }>) =>
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:meta="http://recht.bund.de/rss/meta"><channel><title>BGBl I</title>${items
      .map(
        (item) =>
          `<item><title>${item.title}</title><link>https://www.recht.bund.de/eli/bund/bgbl-1/2026/${item.nr}</link><pubDate>${item.date}</pubDate><meta:typ>Gesetz</meta:typ><meta:fundstelle>BGBl. 2026 I Nr. ${item.nr}</meta:fundstelle><meta:sachgebiet>${item.subject}</meta:sachgebiet></item>`,
      )
      .join("")}</channel></rss>`;

  it("raises only recent employment-related items and records the rest without raising them", async () => {
    const xml = feed([
      {
        title: "Gesetz zur Änderung des Arbeitszeitgesetzes",
        date: TODAY,
        subject: "Arbeitsrecht",
        nr: 301,
      },
      { title: "Gesetz über die Luftfahrt", date: TODAY, subject: "Luftverkehr", nr: 302 },
      { title: "Mindestlohnanpassung", date: "2020-01-01", subject: "Arbeitsrecht", nr: 303 },
    ]);
    const fake = (async () => respond(xml, { type: "text/xml" })) as typeof fetch;
    const id = (await sourceRecord("de-bgbl-feed")).id;

    const first = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(first.changesFound).toBe(1);
    const raised = await getDb().get<{
      title: string;
      provision: string;
      instrument_type: string;
      verification_status: string;
    }>(
      "SELECT title, provision, instrument_type, verification_status FROM regulatory_changes WHERE external_id LIKE 'rss:%'",
    );
    expect(raised).toEqual({
      title: "Gesetz zur Änderung des Arbeitszeitgesetzes",
      provision: "BGBl. 2026 I Nr. 301",
      instrument_type: "statute",
      verification_status: "retrieved",
    });
    expect(
      (
        await getDb().get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM source_documents WHERE source_id = ?",
          [id],
        )
      )?.count,
    ).toBe(3);

    const again = await runMonitoringCheck({
      sourceIds: [id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(again.changesFound).toBe(0);
  });

  it("rejects a response that is not a feed", async () => {
    const fake = (async () =>
      respond("<html>maintenance</html>", { type: "text/html" })) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-feed")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect((await sourceState("es-boe-feed"))?.last_error).toMatch(/not an RSS feed/);
  });
});

describe("provenance and isolation", () => {
  it("refuses a response redirected outside the official domain", async () => {
    const redirected = (async () =>
      respond(JSON.stringify({ status: { code: "200" }, data: [] }), {
        url: "https://boe-mirror.example.com/api",
      })) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-consolidada")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: redirected,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect((await sourceState("es-boe-consolidada"))?.last_error).toMatch(
      /Redirected outside the official domain/,
    );
  });

  it("refuses to fetch a URL that is not official for the source", async () => {
    const record: SourceRecord = {
      id: "src_test",
      country_code: "ES",
      source_name: "Unofficial mirror",
      source_url: "https://boe-mirror.example.com/feed.json",
      source_type: "curated",
      connector: "http_json",
      last_checked_at: null,
    };
    await expect(
      getConnector("http_json").check(record, {
        today: TODAY,
        fetch: (async () => respond("")) as typeof fetch,
        previousMarker: () => undefined,
      }),
    ).rejects.toThrow(/not an official domain/);
  });

  it("retries a dropped connection once, and records success only if the retry works", async () => {
    let calls = 0;
    const flaky = (async () => {
      calls += 1;
      if (calls === 1) throw new Error("fetch failed");
      return respond(
        `<?xml version="1.0"?><rss version="2.0"><channel><title>BOE</title></channel></rss>`,
        { type: "text/xml" },
      );
    }) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-feed")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: flaky,
    });
    expect(calls).toBe(2);
    expect(outcome.sourcesFailed).toBe(0);
    expect((await sourceState("es-boe-feed"))?.last_status).toBe("ok");

    let attempts = 0;
    const down = (async () => {
      attempts += 1;
      throw new Error("fetch failed");
    }) as typeof fetch;
    const failed = await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-feed")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: down,
    });
    expect(attempts).toBe(2);
    expect(failed.sourcesFailed).toBe(1);
    expect((await sourceState("es-boe-feed"))?.last_error).toMatch(/after retry/);
  });

  it("does not retry an HTTP error status", async () => {
    let calls = 0;
    const unavailable = (async () => {
      calls += 1;
      return respond("busy", { status: 503 });
    }) as typeof fetch;
    await runMonitoringCheck({
      sourceIds: [(await sourceRecord("es-boe-feed")).id],
      silent: true,
      retryDelayMs: 0,
      fetchImpl: unavailable,
    });
    expect(calls).toBe(1);
    expect((await sourceState("es-boe-feed"))?.last_error).toMatch(/503/);
  });

  it("keeps checking other sources when one fails", async () => {
    const ids = [(await sourceRecord("es-boe-feed")).id, (await sourceRecord("nl-wettenbank")).id];
    const fake = (async (input: RequestInfo | URL) => {
      if (String(input).includes("boe.es")) throw new Error("connect ECONNRESET");
      const id = /bwb\/([^/]+)\/manifest/.exec(String(input))?.[1] ?? "";
      return respond(
        `<work label="${id}" _latestItem="2027-01-01_0/xml/x.xml"><expression label="2027-01-01_0"><metadata><datum_inwerkingtreding>2027-01-01</datum_inwerkingtreding></metadata></expression></work>`,
        { type: "application/xml" },
      );
    }) as typeof fetch;
    const outcome = await runMonitoringCheck({
      sourceIds: ids,
      silent: true,
      retryDelayMs: 0,
      fetchImpl: fake,
    });
    expect(outcome.sourcesFailed).toBe(1);
    expect(outcome.sourcesChecked).toBe(1);
    expect((await sourceState("nl-wettenbank"))?.last_status).toBe("ok");
    expect((await sourceState("es-boe-feed"))?.last_error).toMatch(/ECONNRESET/);
  });

  it("never opens an issue from a retrieved record, even one related to a rule", async () => {
    const change = await getDb().get<{ id: string }>(
      "SELECT id FROM regulatory_changes WHERE related_rule_key = 'de.arbzg.time-recording' LIMIT 1",
    );
    expect(change).toBeDefined();
    const result = await assessChange(change?.id ?? "");
    expect(result.issuesCreated).toBe(0);
  });

  it("keeps the source, identifier and URL with every retrieved record", async () => {
    const rows = await getDb().all<{
      source_id: string;
      official_identifier: string | null;
      source_url: string | null;
    }>(
      "SELECT source_id, official_identifier, source_url FROM regulatory_changes WHERE verification_status = 'retrieved'",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.source_id).toBeTruthy();
      expect(row.official_identifier).toBeTruthy();
      expect(row.source_url).toMatch(/^https:\/\//);
    }
  });
});
