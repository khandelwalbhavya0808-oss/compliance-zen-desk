/**
 * Regulatory source connectors.
 *
 * A connector turns whatever a source publishes into `NormalizedEntry` records.
 * The monitor knows nothing else about it.
 *
 * Rules every connector follows:
 *   - A failed fetch throws. It is never reported as "no entries", because
 *     "the check failed" and "nothing changed" are different facts.
 *   - A source with no machine-readable interface (or one that blocks automated
 *     clients) uses the `manual` connector, which reports "manual review
 *     required" rather than pretending to have looked.
 *   - API connectors snapshot what they saw. The first observation of a page or
 *     title only records a snapshot; a change is raised when a later check sees
 *     a different version marker. Nothing is invented to make a feed look busy.
 *   - Requests are few and identified: one request per document per check,
 *     with a descriptive User-Agent and a timeout.
 *
 * Connectors are pure apart from `fetch`: they read previous snapshots through
 * the context and return snapshot updates for the monitor to persist, so a
 * snapshot only moves forward once the change it implies has been stored.
 */
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

import type {
  ChangeKind,
  InstrumentType,
  JurisdictionLevel,
  VerificationStatus,
} from "@/shared/jurisdictions";
import type { Severity } from "@/shared/types";
import { isOfficialHost, isOfficialUrl } from "./official-domains";
import { getSourceDefinition } from "./registry";
import type { BaselineProvision, FeedEntry, SourceDefinition, TrackedDocument } from "./rules";

export interface NormalizedEntry {
  externalId: string;
  ruleKey: string | null;
  topic: string;
  title: string;
  description: string;
  sourceReference: string;
  severity: Severity;
  requirements: string[];
  publicationDate: string;
  /** `null` when the source gives no effective date or it was not verified. */
  effectiveDate: string | null;
  changeKind: ChangeKind;
  verificationStatus: VerificationStatus;
  /** What kind of legal material this is; guidance is never recorded as law. */
  instrumentType?: InstrumentType | null | undefined;
  /** The source's own identifier (CELEX, BOE-A, BWBR, FR citation, ELI). */
  officialIdentifier?: string | null | undefined;
  /** An existing rule this material concerns. Informational; never triggers assessment. */
  relatedRuleKey?: string | null | undefined;
  provision: string | null;
  sourceUrl: string | null;
  subdivisionScope: string[] | null;
  jurisdictionLevel: JurisdictionLevel | null;
  verifiedAt: string | null;
}

export interface SourceRecord {
  id: string;
  country_code: string;
  source_name: string;
  source_url: string;
  source_type: string;
  connector: string;
  last_checked_at: string | null;
}

export interface SnapshotUpdate {
  documentKey: string;
  title: string;
  url: string;
  versionMarker: string;
  changed: boolean;
  instrumentType?: InstrumentType | undefined;
  relatedRuleKey?: string | undefined;
  /** Metadata as published: dates, official status line, version label. */
  metadata?: Record<string, string> | undefined;
}

export interface ConnectorContext {
  today: string;
  fetch: typeof fetch;
  /** Version marker last stored for a document of this source, if any. */
  previousMarker(documentKey: string): string | undefined;
  /** Pause before the single retry of a network failure. */
  retryDelayMs?: number | undefined;
}

export interface ConnectorResult {
  outcome: "ok" | "manual";
  entries: NormalizedEntry[];
  snapshots: SnapshotUpdate[];
  documentsChecked: number;
}

export interface SourceConnector {
  readonly kind: string;
  /** Live connectors reach the internet and are skipped when seeding. */
  readonly live: boolean;
  check(source: SourceRecord, context: ConnectorContext): Promise<ConnectorResult>;
}

export class SourceCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceCheckError";
  }
}

const USER_AGENT = "Kindred-compliance-monitor/1.0 (employment-contract compliance; low volume)";
const TIMEOUT_MS = 15_000;
/** Federal Register documents older than this are snapshotted but not raised. */
const RECENT_WINDOW_DAYS = 120;

export function isoDay(offsetDays: number, from: Date = new Date()): string {
  const date = new Date(from);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

/**
 * One request to an official source. Refuses a URL outside the source's
 * official domains, and refuses a response that was redirected outside them,
 * so a moved or hijacked page can never be read as the official text.
 */
async function request(
  context: ConnectorContext,
  source: SourceRecord,
  url: string,
  init: { accept: string; method?: "GET" | "POST"; body?: URLSearchParams } = {
    accept: "application/json",
  },
): Promise<Response> {
  if (!isOfficialUrl(source.country_code, url)) {
    throw new SourceCheckError(`Refused to fetch ${url}: not an official domain for this source`);
  }
  // One retry for a network-level failure (a dropped connection, a reset);
  // never for an HTTP error status, which is an answer, not a glitch.
  let response: Response | undefined;
  for (let attempt = 1; !response; attempt += 1) {
    try {
      response = await context.fetch(url, {
        method: init.method ?? "GET",
        headers: { accept: init.accept, "user-agent": USER_AGENT },
        ...(init.body ? { body: init.body } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt >= 2) {
        const reason = error instanceof Error ? error.message : "network error";
        throw new SourceCheckError(`Request failed after retry: ${reason}`);
      }
      await new Promise((resolve) => setTimeout(resolve, context.retryDelayMs ?? 1_000));
    }
  }
  if (response.url) {
    const finalHost = new URL(response.url).host;
    if (!isOfficialHost(source.country_code, finalHost)) {
      throw new SourceCheckError(`Redirected outside the official domain (${finalHost})`);
    }
  }
  if (!response.ok) throw new SourceCheckError(`Source responded with HTTP ${response.status}`);
  return response;
}

async function getJson(
  context: ConnectorContext,
  source: SourceRecord,
  url: string,
): Promise<unknown> {
  const response = await request(context, source, url);
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new SourceCheckError("Source returned a response that is not valid JSON");
  }
}

/** Decodes XML in the charset it declares (the BOE feed is ISO-8859-1). */
async function getXml(
  context: ConnectorContext,
  source: SourceRecord,
  url: string,
): Promise<string> {
  const response = await request(context, source, url, {
    accept: "application/xml, text/xml, application/rss+xml",
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const head = new TextDecoder("ascii").decode(bytes.slice(0, 200));
  const declared =
    /encoding="([^"]+)"/i.exec(head)?.[1] ??
    /charset=([^;]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(declared.trim().toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function trackedDocuments(definition: SourceDefinition | undefined): TrackedDocument[] {
  const raw = definition?.config?.["documents"];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new SourceCheckError("No tracked documents configured");
  }
  return raw as TrackedDocument[];
}

/* ------------------------------------------------------- XML helpers --- */

function decodeEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Text of the first `<tag>` (namespaced tags allowed, e.g. `meta:typ`). */
export function xmlText(xml: string, tag: string): string | null {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)</${escaped}>`, "i").exec(xml);
  return match?.[1] !== undefined ? decodeEntities(match[1]) : null;
}

export function xmlAttribute(xml: string, tag: string, attribute: string): string | null {
  const match = new RegExp(`<${tag}\\b[^>]*\\s${attribute}="([^"]*)"`, "i").exec(xml);
  return match?.[1] ?? null;
}

function xmlBlocks(xml: string, tag: string): string[] {
  return xml.match(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "gi")) ?? [];
}

/**
 * Reads the first file of a ZIP archive through its central directory — enough
 * for the single-XML archives gesetze-im-internet.de publishes, without a
 * dependency.
 */
export function readFirstZipEntry(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SourceCheckError("Archive has no central directory");
  const central = view.getUint32(eocd + 16, true);
  if (view.getUint32(central, true) !== 0x02014b50) {
    throw new SourceCheckError("Archive central directory is malformed");
  }
  const method = view.getUint16(central + 10, true);
  const compressedSize = view.getUint32(central + 20, true);
  const localOffset = view.getUint32(central + 42, true);
  if (view.getUint32(localOffset, true) !== 0x04034b50) {
    throw new SourceCheckError("Archive entry header is malformed");
  }
  const nameLength = view.getUint16(localOffset + 26, true);
  const extraLength = view.getUint16(localOffset + 28, true);
  const start = localOffset + 30 + nameLength + extraLength;
  const data = bytes.subarray(start, start + compressedSize);
  if (method === 0) return new TextDecoder("utf-8").decode(data);
  if (method === 8) return new TextDecoder("utf-8").decode(inflateRawSync(data));
  throw new SourceCheckError(`Unsupported archive compression method ${method}`);
}

function definitionFor(source: SourceRecord): SourceDefinition | undefined {
  return getSourceDefinition(source.country_code, source.source_name);
}

/* -------------------------------------------------- bundled sample feed --- */

export function normalizeFeedEntry(entry: FeedEntry, from: Date = new Date()): NormalizedEntry {
  return {
    externalId: entry.externalId,
    ruleKey: entry.ruleKey,
    topic: entry.topic,
    title: entry.title,
    description: entry.description,
    sourceReference: entry.sourceReference,
    severity: entry.severity,
    requirements: entry.requirements,
    publicationDate: isoDay(-entry.publishedDaysAgo, from),
    effectiveDate: isoDay(entry.effectiveInDays, from),
    changeKind: "update",
    verificationStatus: "illustrative",
    provision: null,
    sourceUrl: null,
    subdivisionScope: null,
    jurisdictionLevel: null,
    verifiedAt: null,
  };
}

const staticFeedConnector: SourceConnector = {
  kind: "static_feed",
  live: false,
  async check(source, context) {
    const definition = definitionFor(source);
    if (!definition) throw new SourceCheckError("No bundled feed is registered for this source");
    // A source only serves what it has actually published by now.
    const entries = definition.entries
      .map((entry) => normalizeFeedEntry(entry))
      .filter((entry) => entry.publicationDate <= context.today);
    return { outcome: "ok", entries, snapshots: [], documentsChecked: entries.length };
  },
};

/* -------------------------------------------- verified provision records --- */

/** Baselines are curated from the official text, not fetched, so they load on every check. */
export function baselineEntries(definition: SourceDefinition | undefined): NormalizedEntry[] {
  return (definition?.baselines ?? []).map((baseline: BaselineProvision) => ({
    externalId: baseline.externalId,
    ruleKey: baseline.ruleKey,
    topic: baseline.topic,
    title: baseline.title,
    description: baseline.description,
    sourceReference: baseline.provision,
    severity: baseline.severity,
    requirements: baseline.requirements,
    publicationDate: baseline.lastVerified,
    effectiveDate: baseline.effectiveDate,
    changeKind: "baseline",
    verificationStatus: "verified",
    provision: baseline.provision,
    sourceUrl: baseline.sourceUrl,
    subdivisionScope: baseline.subdivisionScope,
    jurisdictionLevel: baseline.jurisdictionLevel,
    verifiedAt: baseline.lastVerified,
  }));
}

/* ------------------------------------------------------------- manual --- */

const manualConnector: SourceConnector = {
  kind: "manual",
  live: false,
  async check() {
    return { outcome: "manual", entries: [], snapshots: [], documentsChecked: 0 };
  },
};

/* -------------------------------------------------- Federal Register API --- */

interface FederalRegisterDocument {
  document_number?: unknown;
  citation?: unknown;
  title?: unknown;
  type?: unknown;
  publication_date?: unknown;
  effective_on?: unknown;
  html_url?: unknown;
}

function federalRegisterKind(type: string, title: string): ChangeKind {
  if (/correction/i.test(title)) return "correction";
  if (type === "Rule") return "amendment";
  if (type === "Proposed Rule") return "proposed";
  return "notice";
}

export function federalRegisterUrl(agency: string): string {
  const params = new URLSearchParams();
  params.set("per_page", "20");
  params.set("order", "newest");
  params.append("conditions[agencies][]", agency);
  for (const field of [
    "document_number",
    "citation",
    "title",
    "type",
    "publication_date",
    "effective_on",
    "html_url",
  ]) {
    params.append("fields[]", field);
  }
  return `https://www.federalregister.gov/api/v1/documents.json?${params.toString()}`;
}

const federalRegisterConnector: SourceConnector = {
  kind: "federal_register_api",
  live: true,
  async check(source, context) {
    const agency = definitionFor(source)?.config?.["agency"];
    if (typeof agency !== "string") throw new SourceCheckError("No agency configured");

    const payload = (await getJson(context, source, federalRegisterUrl(agency))) as {
      results?: unknown;
    };
    if (!Array.isArray(payload.results)) {
      throw new SourceCheckError("Federal Register response had no results list");
    }

    const cutoff = isoDay(-RECENT_WINDOW_DAYS, new Date(`${context.today}T00:00:00Z`));
    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const raw of payload.results as FederalRegisterDocument[]) {
      const number = typeof raw.document_number === "string" ? raw.document_number : null;
      const title = typeof raw.title === "string" ? raw.title : null;
      const published = typeof raw.publication_date === "string" ? raw.publication_date : null;
      if (!number || !title || !published) continue;
      if (context.previousMarker(number) !== undefined) continue;

      const url = typeof raw.html_url === "string" ? raw.html_url : source.source_url;
      const type = typeof raw.type === "string" ? raw.type : "Document";
      const citation = typeof raw.citation === "string" ? raw.citation : `FR Doc. ${number}`;
      const recent = published >= cutoff;
      snapshots.push({
        documentKey: number,
        title,
        url,
        versionMarker: published,
        changed: recent,
      });
      if (!recent) continue;

      entries.push({
        externalId: `fr:${number}`,
        ruleKey: null,
        topic: source.source_name.replace(/^Federal Register — /, ""),
        title,
        description: `${type} published in the Federal Register (${citation}). Retrieved from the official API; it has not been analysed against contracts and opens no issues on its own.`,
        sourceReference: citation,
        severity: type === "Rule" ? "medium" : "low",
        requirements: [],
        publicationDate: published,
        effectiveDate: typeof raw.effective_on === "string" ? raw.effective_on : null,
        changeKind: federalRegisterKind(type, title),
        verificationStatus: "retrieved",
        instrumentType:
          type === "Rule"
            ? "statutory_instrument"
            : type === "Proposed Rule"
              ? "proposal"
              : "government_notice",
        officialIdentifier: citation,
        provision: citation,
        sourceUrl: url,
        subdivisionScope: null,
        jurisdictionLevel: "federal",
        verifiedAt: null,
      });
    }

    return {
      outcome: "ok",
      entries,
      snapshots,
      documentsChecked: (payload.results as unknown[]).length,
    };
  },
};

/* ---------------------------------------------------- eCFR versioner API --- */

const ecfrConnector: SourceConnector = {
  kind: "ecfr_versioner",
  live: true,
  async check(source, context) {
    const titleNumber = definitionFor(source)?.config?.["title"];
    if (typeof titleNumber !== "number") throw new SourceCheckError("No CFR title configured");

    const payload = (await getJson(
      context,
      source,
      "https://www.ecfr.gov/api/versioner/v1/titles.json",
    )) as { titles?: unknown };
    if (!Array.isArray(payload.titles)) throw new SourceCheckError("eCFR response had no titles");

    const title = (payload.titles as Array<Record<string, unknown>>).find(
      (t) => t["number"] === titleNumber,
    );
    const marker = title?.["latest_amended_on"];
    if (!title || typeof marker !== "string") {
      throw new SourceCheckError(`eCFR did not report Title ${titleNumber}`);
    }

    const key = `title-${titleNumber}`;
    const name = typeof title["name"] === "string" ? title["name"] : `Title ${titleNumber}`;
    const previous = context.previousMarker(key);
    const url = `https://www.ecfr.gov/current/title-${titleNumber}`;
    const snapshot: SnapshotUpdate = {
      documentKey: key,
      title: `Title ${titleNumber} — ${name}`,
      url,
      versionMarker: marker,
      changed: previous !== undefined && previous !== marker,
    };

    if (!snapshot.changed) {
      return { outcome: "ok", entries: [], snapshots: [snapshot], documentsChecked: 1 };
    }

    return {
      outcome: "ok",
      snapshots: [snapshot],
      documentsChecked: 1,
      entries: [
        {
          externalId: `ecfr:${key}:${marker}`,
          ruleKey: null,
          topic: `CFR Title ${titleNumber} (${name})`,
          title: `eCFR Title ${titleNumber} (${name}) amended`,
          description: `The eCFR reports a new latest amendment date for Title ${titleNumber} (${marker}; previously ${previous}). The parts affected are listed in the eCFR's recent changes. Not yet analysed against contracts.`,
          sourceReference: `eCFR Title ${titleNumber}, latest amendment ${marker}`,
          severity: "low",
          requirements: [],
          publicationDate: marker,
          effectiveDate: null,
          changeKind: "amendment",
          verificationStatus: "retrieved",
          instrumentType: "statutory_instrument",
          officialIdentifier: `${titleNumber} CFR`,
          provision: `${titleNumber} CFR`,
          sourceUrl: `https://www.ecfr.gov/recent-changes?search%5Bhierarchy%5D%5Btitle%5D=${titleNumber}`,
          subdivisionScope: null,
          jurisdictionLevel: "federal",
          verifiedAt: null,
        },
      ],
    };
  },
};

/* -------------------------------------------------- GOV.UK Content API --- */

const govukConnector: SourceConnector = {
  kind: "govuk_content_api",
  live: true,
  async check(source, context) {
    const paths = definitionFor(source)?.config?.["paths"];
    if (!Array.isArray(paths) || paths.length === 0) {
      throw new SourceCheckError("No GOV.UK pages configured");
    }

    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    // Sequential on purpose: a handful of polite requests, not a burst.
    for (const path of paths) {
      if (typeof path !== "string") continue;
      const payload = (await getJson(
        context,
        source,
        `https://www.gov.uk/api/content${path}`,
      )) as Record<string, unknown>;
      const marker = payload["public_updated_at"];
      const title = typeof payload["title"] === "string" ? payload["title"].trim() : path;
      if (typeof marker !== "string") {
        throw new SourceCheckError(`GOV.UK page ${path} has no public_updated_at`);
      }

      const previous = context.previousMarker(path);
      const changed = previous !== undefined && previous !== marker;
      const url = `https://www.gov.uk${path}`;
      snapshots.push({ documentKey: path, title, url, versionMarker: marker, changed });
      if (!changed) continue;

      entries.push({
        externalId: `govuk:${path}:${marker}`,
        ruleKey: null,
        topic: title,
        title: `GOV.UK guidance updated: ${title}`,
        description:
          "GOV.UK published a new public update to this guidance page. Guidance is not legislation; the update has not been analysed against contracts and opens no issues on its own.",
        sourceReference: `GOV.UK — ${title}`,
        severity: "low",
        requirements: [],
        publicationDate: marker.slice(0, 10),
        effectiveDate: null,
        changeKind: "guidance_update",
        verificationStatus: "retrieved",
        instrumentType: "guidance",
        provision: null,
        sourceUrl: url,
        subdivisionScope: null,
        jurisdictionLevel: "national",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: snapshots.length };
  },
};

/* ----------------------------------------------------------- JSON feed --- */

/**
 * Reads a JSON feed of the same shape a curated legal-data provider would
 * expose. Entries are recorded as retrieved, not verified, so they never open
 * issues by themselves. A failed request fails the check.
 */
const httpJsonConnector: SourceConnector = {
  kind: "http_json",
  live: true,
  async check(source, context) {
    const payload = (await getJson(context, source, source.source_url)) as { entries?: unknown };
    if (!Array.isArray(payload.entries)) throw new SourceCheckError("Feed had no entries list");

    const entries = payload.entries.flatMap((item): NormalizedEntry[] => {
      const entry = item as Partial<NormalizedEntry>;
      if (!entry.externalId || !entry.title || !entry.publicationDate) return [];
      return [
        {
          externalId: entry.externalId,
          ruleKey: entry.ruleKey ?? null,
          topic: entry.topic ?? "Regulatory update",
          title: entry.title,
          description: entry.description ?? "",
          sourceReference: entry.sourceReference ?? source.source_name,
          severity: entry.severity ?? "low",
          requirements: Array.isArray(entry.requirements) ? entry.requirements : [],
          publicationDate: entry.publicationDate,
          effectiveDate: entry.effectiveDate ?? null,
          changeKind: "update",
          verificationStatus: "retrieved",
          provision: entry.provision ?? null,
          sourceUrl: entry.sourceUrl ?? null,
          subdivisionScope: null,
          jurisdictionLevel: null,
          verifiedAt: null,
        },
      ];
    });
    return { outcome: "ok", entries, snapshots: [], documentsChecked: entries.length };
  },
};

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

/** `20261009T094722Z` or `20151023` → `2026-10-09` / `2015-10-23`. */
function compactDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/* ------------------------------------------- gesetze-im-internet.de (DE) --- */

/**
 * German federal statutes as published by the Federal Ministry of Justice: one
 * small XML archive per law. The archive is rebuilt often, so its timestamp is
 * not a change signal; the official status line (`standangabe`, e.g. "Zuletzt
 * geändert durch Art. 2 G v. 14.6.2021 I 1762") is, and that is what is compared.
 */
const giiConnector: SourceConnector = {
  kind: "gii_xml",
  live: true,
  async check(source, context) {
    const documents = trackedDocuments(definitionFor(source));
    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const doc of documents) {
      const response = await request(
        context,
        source,
        `https://www.gesetze-im-internet.de/${doc.id}/xml.zip`,
        { accept: "application/zip" },
      );
      const xml = readFirstZipEntry(new Uint8Array(await response.arrayBuffer()));
      const header = xmlText(xml, "metadaten") ?? "";
      const abbreviation = xmlText(header, "jurabk");
      const longTitle = xmlText(header, "langue") ?? doc.title;
      const enacted = xmlText(header, "ausfertigung-datum");
      const status = xmlBlocks(header, "standangabe").map(
        (block) => `${xmlText(block, "standtyp") ?? ""}: ${xmlText(block, "standkommentar") ?? ""}`,
      );
      if (!abbreviation || (!enacted && status.length === 0)) {
        throw new SourceCheckError(`gesetze-im-internet.de returned unexpected XML for ${doc.id}`);
      }

      const marker = status.length > 0 ? status.join(" | ") : `Ausfertigung ${enacted}`;
      const previous = context.previousMarker(doc.id);
      const changed = previous !== undefined && previous !== marker;
      const pageUrl = `https://www.gesetze-im-internet.de/${doc.id}/`;
      const identifier = xmlAttribute(xml, "dokumente", "doknr") ?? doc.id;

      snapshots.push({
        documentKey: doc.id,
        title: `${longTitle} (${abbreviation})`,
        url: pageUrl,
        versionMarker: marker,
        changed,
        instrumentType: doc.instrumentType,
        relatedRuleKey: doc.relatedRuleKey,
        metadata: {
          abbreviation,
          officialIdentifier: identifier,
          enacted: enacted ?? "",
          status: status.join(" | "),
          builtAt: xmlAttribute(xml, "dokumente", "builddate") ?? "",
        },
      });
      if (!changed) continue;

      entries.push({
        externalId: `gii:${doc.id}:${shortHash(marker)}`,
        ruleKey: null,
        topic: doc.title,
        title: `${abbreviation}: consolidated text updated`,
        description: `gesetze-im-internet.de now records "${marker}" for the ${longTitle} (previously "${previous}"). The consolidated text has changed. It has been retrieved from the official source but not analysed against contracts, and opens no issues on its own.`,
        sourceReference: `${abbreviation} — ${status[status.length - 1] ?? marker}`,
        severity: "low",
        requirements: [],
        publicationDate: context.today,
        effectiveDate: null,
        changeKind: "amendment",
        verificationStatus: "retrieved",
        instrumentType: doc.instrumentType,
        officialIdentifier: identifier,
        relatedRuleKey: doc.relatedRuleKey ?? null,
        provision: abbreviation,
        sourceUrl: pageUrl,
        subdivisionScope: null,
        jurisdictionLevel: "national",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: documents.length };
  },
};

/* ------------------------------------- BOE consolidated legislation (ES) --- */

interface BoeMetadata {
  fecha_actualizacion?: unknown;
  identificador?: unknown;
  rango?: { texto?: unknown };
  numero_oficial?: unknown;
  titulo?: unknown;
  fecha_publicacion?: unknown;
  fecha_vigencia?: unknown;
  estatus_derogacion?: unknown;
  url_eli?: unknown;
  url_html_consolidada?: unknown;
}

/**
 * The BOE open-data API for consolidated legislation. Each tracked law's
 * `fecha_actualizacion` is the date the BOE last updated its consolidated text;
 * a new date means the law, as consolidated, has changed.
 */
const boeConsolidatedConnector: SourceConnector = {
  kind: "boe_consolidated",
  live: true,
  async check(source, context) {
    const documents = trackedDocuments(definitionFor(source));
    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const doc of documents) {
      const payload = (await getJson(
        context,
        source,
        `https://www.boe.es/datosabiertos/api/legislacion-consolidada/id/${encodeURIComponent(doc.id)}/metadatos`,
      )) as { status?: { code?: unknown }; data?: unknown };
      const record = Array.isArray(payload.data) ? (payload.data[0] as BoeMetadata) : undefined;
      const updated =
        typeof record?.fecha_actualizacion === "string" ? record.fecha_actualizacion : null;
      if (String(payload.status?.code) !== "200" || !record || !updated) {
        throw new SourceCheckError(`BOE returned no consolidated metadata for ${doc.id}`);
      }

      const title = typeof record.titulo === "string" ? record.titulo : doc.title;
      const rank = typeof record.rango?.texto === "string" ? record.rango.texto : "";
      const number = typeof record.numero_oficial === "string" ? record.numero_oficial : "";
      const provision = [rank, number].filter(Boolean).join(" ") || doc.id;
      const url =
        typeof record.url_html_consolidada === "string" &&
        isOfficialUrl("ES", record.url_html_consolidada)
          ? record.url_html_consolidada
          : `https://www.boe.es/buscar/act.php?id=${doc.id}`;
      const previous = context.previousMarker(doc.id);
      const changed = previous !== undefined && previous !== updated;

      snapshots.push({
        documentKey: doc.id,
        title,
        url,
        versionMarker: updated,
        changed,
        instrumentType: doc.instrumentType,
        relatedRuleKey: doc.relatedRuleKey,
        metadata: {
          officialIdentifier: doc.id,
          rank,
          officialNumber: number,
          published: compactDate(record.fecha_publicacion) ?? "",
          inForceFrom: compactDate(record.fecha_vigencia) ?? "",
          consolidatedTextUpdated: compactDate(updated) ?? updated,
          repealed: record.estatus_derogacion === "S" ? "yes" : "no",
          eli: typeof record.url_eli === "string" ? record.url_eli : "",
        },
      });
      if (!changed) continue;

      entries.push({
        externalId: `boe:${doc.id}:${updated}`,
        ruleKey: null,
        topic: doc.title,
        title: `${provision}: consolidated text updated`,
        description: `The BOE updated its consolidated text of ${title} on ${compactDate(updated) ?? updated} (previous update ${compactDate(previous) ?? previous}). Retrieved from the official API; the amendment has not been analysed against contracts and opens no issues on its own.`,
        sourceReference: `${provision} (${doc.id}), consolidated text`,
        severity: "low",
        requirements: [],
        publicationDate: compactDate(updated) ?? context.today,
        effectiveDate: null,
        changeKind: "amendment",
        verificationStatus: "retrieved",
        instrumentType: doc.instrumentType,
        officialIdentifier: doc.id,
        relatedRuleKey: doc.relatedRuleKey ?? null,
        provision,
        sourceUrl: url,
        subdivisionScope: null,
        jurisdictionLevel: "national",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: documents.length };
  },
};

/* ------------------------------------------ Dutch Wettenbank (BWB, NL) --- */

/**
 * The KOOP repository behind wetten.overheid.nl publishes a manifest per
 * regulation listing every consolidated version, labelled by the date it
 * enters into force. A new latest version means the regulation was amended;
 * its label carries the official in-force date.
 */
const bwbManifestConnector: SourceConnector = {
  kind: "bwb_manifest",
  live: true,
  async check(source, context) {
    const documents = trackedDocuments(definitionFor(source));
    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const doc of documents) {
      const xml = await getXml(
        context,
        source,
        `https://repository.officiele-overheidspublicaties.nl/bwb/${encodeURIComponent(doc.id)}/manifest.xml`,
      );
      const latestItem = xmlAttribute(xml, "work", "_latestItem");
      const label = latestItem?.split("/")[0];
      if (!label || xmlAttribute(xml, "work", "label") !== doc.id) {
        throw new SourceCheckError(`BWB manifest for ${doc.id} had no latest version`);
      }
      const expression =
        xmlBlocks(xml, "expression").find((block) => block.includes(`label="${label}"`)) ?? "";
      const inForce = xmlText(expression, "datum_inwerkingtreding") ?? label.slice(0, 10);
      const url = `https://wetten.overheid.nl/${doc.id}/${inForce}`;
      const previous = context.previousMarker(doc.id);
      const changed = previous !== undefined && previous !== label;

      snapshots.push({
        documentKey: doc.id,
        title: doc.title,
        url,
        versionMarker: label,
        changed,
        instrumentType: doc.instrumentType,
        relatedRuleKey: doc.relatedRuleKey,
        metadata: {
          officialIdentifier: doc.id,
          latestVersion: label,
          versionInForceFrom: inForce,
          firstInForce: xmlText(xml, "datum_inwerkingtreding") ?? "",
        },
      });
      if (!changed) continue;

      entries.push({
        externalId: `bwb:${doc.id}:${label}`,
        ruleKey: null,
        topic: doc.title,
        title: `${doc.title}: new consolidated version from ${inForce}`,
        description: `wetten.overheid.nl lists a new consolidated version of the ${doc.title} (${doc.id}), in force from ${inForce} (previous latest version ${previous}). Retrieved from the official repository; it has not been analysed against contracts and opens no issues on its own.`,
        sourceReference: `${doc.title} (${doc.id}), version ${label}`,
        severity: "low",
        requirements: [],
        publicationDate: context.today,
        effectiveDate: /^\d{4}-\d{2}-\d{2}$/.test(inForce) ? inForce : null,
        changeKind: "amendment",
        verificationStatus: "retrieved",
        instrumentType: doc.instrumentType,
        officialIdentifier: doc.id,
        relatedRuleKey: doc.relatedRuleKey ?? null,
        provision: `${doc.title} (${doc.id})`,
        sourceUrl: url,
        subdivisionScope: null,
        jurisdictionLevel: "national",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: documents.length };
  },
};

/* ------------------------------------- EU Publications Office Cellar (EU) --- */

const CELLAR_SPARQL = "https://publications.europa.eu/webapi/rdf/sparql";
const XSD_STRING = "http://www.w3.org/2001/XMLSchema#string";

interface SparqlBinding {
  [name: string]: { value: string } | undefined;
}

async function sparql(
  context: ConnectorContext,
  source: SourceRecord,
  query: string,
): Promise<SparqlBinding[]> {
  const response = await request(context, source, CELLAR_SPARQL, {
    accept: "application/sparql-results+json",
    method: "POST",
    body: new URLSearchParams({ query }),
  });
  let payload: { results?: { bindings?: unknown } };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new SourceCheckError("Cellar returned a response that is not valid JSON");
  }
  if (!Array.isArray(payload.results?.bindings)) {
    throw new SourceCheckError("Cellar response had no result bindings");
  }
  return payload.results.bindings as SparqlBinding[];
}

/** Corrigenda are CELEX numbers with an `R(nn)` suffix; consolidated texts start with `0`. */
function cellarRelationKind(celex: string): { kind: ChangeKind; instrument: InstrumentType } {
  if (/R\(\d+\)$/.test(celex)) return { kind: "correction", instrument: "eu_corrigendum" };
  if (celex.startsWith("0")) return { kind: "amendment", instrument: "eu_consolidated_text" };
  return { kind: "amendment", instrument: "eu_directive" };
}

/**
 * EU acts tracked by CELEX number through the Publications Office's SPARQL
 * endpoint (the data behind EUR-Lex, whose web pages challenge automated
 * clients). Two queries per check: the acts themselves, then the corrigenda,
 * amending acts and consolidated versions linked to them. A new linked document
 * is the change signal.
 *
 * Directives bind Member States, not employers: a change here is recorded for
 * the EU and never assessed against a contract directly.
 */
const cellarConnector: SourceConnector = {
  kind: "eurlex_cellar",
  live: true,
  async check(source, context) {
    const documents = trackedDocuments(definitionFor(source));
    const values = documents.map((doc) => `"${doc.id}"^^<${XSD_STRING}>`).join(" ");

    const acts = await sparql(
      context,
      source,
      `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
SELECT ?celex ?date ?force ?title WHERE {
  VALUES ?celex { ${values} }
  ?work cdm:resource_legal_id_celex ?celex .
  OPTIONAL { ?work cdm:work_date_document ?date . }
  OPTIONAL { ?work cdm:resource_legal_in-force ?force . }
  OPTIONAL { ?exp cdm:expression_belongs_to_work ?work ;
                  cdm:expression_uses_language <http://publications.europa.eu/resource/authority/language/ENG> ;
                  cdm:expression_title ?title . }
}`,
    );
    const related = await sparql(
      context,
      source,
      `PREFIX cdm: <http://publications.europa.eu/ontology/cdm#>
SELECT ?celex ?other ?otherDate WHERE {
  VALUES ?celex { ${values} }
  ?work cdm:resource_legal_id_celex ?celex .
  { ?o cdm:resource_legal_corrects_resource_legal ?work . }
  UNION { ?o cdm:resource_legal_amends_resource_legal ?work . }
  UNION { ?o cdm:act_consolidated_consolidates_resource_legal ?work . }
  ?o cdm:resource_legal_id_celex ?other .
  OPTIONAL { ?o cdm:work_date_document ?otherDate . }
}`,
    );

    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const doc of documents) {
      const act = acts.find((row) => row["celex"]?.value === doc.id);
      if (!act) throw new SourceCheckError(`Cellar did not return CELEX ${doc.id}`);

      const links = related.filter((row) => row["celex"]?.value === doc.id);
      const linked = [...new Set(links.map((row) => row["other"]?.value ?? ""))]
        .filter(Boolean)
        .sort();
      const inForce = act["force"]?.value === "1" || act["force"]?.value === "true";
      const marker = `${inForce ? "in-force" : "not-in-force"}|${linked.join(",")}`;
      const title = act["title"]?.value ?? doc.title;
      const url = `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${doc.id}`;
      const previous = context.previousMarker(doc.id);
      const changed = previous !== undefined && previous !== marker;

      snapshots.push({
        documentKey: doc.id,
        title,
        url,
        versionMarker: marker,
        changed,
        instrumentType: doc.instrumentType,
        relatedRuleKey: doc.relatedRuleKey,
        metadata: {
          officialIdentifier: doc.id,
          documentDate: act["date"]?.value ?? "",
          inForce: inForce ? "yes" : "no",
          linkedDocuments: linked.join(", "),
        },
      });
      if (!changed) continue;

      const before = new Set((previous?.split("|")[1] ?? "").split(",").filter(Boolean));
      const added = linked.filter((celex) => !before.has(celex));
      const lead = added[0];
      const nature = lead
        ? cellarRelationKind(lead)
        : { kind: "update" as const, instrument: doc.instrumentType };
      const dates = links
        .filter((row) => added.includes(row["other"]?.value ?? ""))
        .map((row) => row["otherDate"]?.value ?? "")
        .filter((date) => /^\d{4}-\d{2}-\d{2}/.test(date))
        .sort();

      entries.push({
        externalId: `cellar:${doc.id}:${shortHash(marker)}`,
        ruleKey: null,
        topic: doc.title,
        title: `${doc.title}: ${
          nature.kind === "correction"
            ? "corrigendum published"
            : added.length > 0
              ? "new linked act or consolidated version"
              : "status changed"
        }`,
        description: `The EU Publications Office lists ${
          added.length > 0
            ? `new documents linked to CELEX ${doc.id}: ${added.join(", ")}`
            : `a change in the status of CELEX ${doc.id}`
        }. ${
          doc.instrumentType === "eu_directive"
            ? "A directive binds Member States and reaches employment contracts only through national implementing law, so this is not assessed against contracts directly."
            : "Retrieved from the official source and not yet analysed against contracts."
        }`,
        sourceReference: `CELEX ${doc.id}${lead ? ` — ${lead}` : ""}`,
        severity: "low",
        requirements: [],
        publicationDate: dates[dates.length - 1]?.slice(0, 10) ?? context.today,
        effectiveDate: null,
        changeKind: nature.kind,
        verificationStatus: "retrieved",
        instrumentType: nature.instrument,
        officialIdentifier: lead ?? doc.id,
        relatedRuleKey: doc.relatedRuleKey ?? null,
        provision: title.length > 160 ? `${title.slice(0, 157)}…` : title,
        sourceUrl: url,
        subdivisionScope: null,
        jurisdictionLevel: "supranational",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: documents.length };
  },
};

/* --------------------------------------------- official gazette RSS feeds --- */

interface FeedItem {
  key: string;
  fields: Record<string, string>;
}

function parseFeed(xml: string): FeedItem[] {
  return xmlBlocks(xml, "item").map((block) => {
    const fields: Record<string, string> = {};
    const inner = block.replace(/^<item\b[^>]*>/i, "").replace(/<\/item>$/i, "");
    for (const match of inner.matchAll(/<([a-zA-Z][\w:-]*)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) {
      const name = match[1] ?? "";
      const value = decodeEntities(match[2] ?? "");
      // Repeated tags (several <category> elements) are kept, joined.
      fields[name] = name in fields ? `${fields[name]} | ${value}` : value;
    }
    return { key: fields["guid"] || fields["link"] || fields["title"] || "", fields };
  });
}

function feedDate(value: string | undefined): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

/**
 * An official gazette's RSS feed. A gazette publishes every kind of law, so
 * each source declares which fields to match and which patterns mark an item
 * as employment-related; everything else is snapshotted (so it is not
 * re-examined) but not raised. Items older than the recent window are
 * snapshotted on first sight rather than raised as news.
 */
const rssFeedConnector: SourceConnector = {
  kind: "rss_feed",
  live: true,
  async check(source, context) {
    const config = definitionFor(source)?.config ?? {};
    const feedUrl = config["feedUrl"];
    const fields = config["matchFields"];
    const patterns = config["matchPatterns"];
    if (typeof feedUrl !== "string" || !Array.isArray(fields) || !Array.isArray(patterns)) {
      throw new SourceCheckError("Feed URL or match rules not configured");
    }
    const matchers = (patterns as string[]).map((pattern) => new RegExp(pattern, "u"));
    const recentDays = typeof config["recentDays"] === "number" ? config["recentDays"] : 30;
    const typeField = typeof config["typeField"] === "string" ? config["typeField"] : null;
    const referenceField =
      typeof config["referenceField"] === "string" ? config["referenceField"] : null;
    const referencePattern =
      typeof config["referencePattern"] === "string"
        ? new RegExp(config["referencePattern"], "u")
        : null;

    const xml = await getXml(context, source, feedUrl);
    if (!/<rss\b|<feed\b/i.test(xml)) throw new SourceCheckError("Response is not an RSS feed");
    const items = parseFeed(xml).filter((item) => item.key);
    const cutoff = isoDay(-recentDays, new Date(`${context.today}T00:00:00Z`));

    const entries: NormalizedEntry[] = [];
    const snapshots: SnapshotUpdate[] = [];

    for (const item of items) {
      if (context.previousMarker(item.key) !== undefined) continue;
      const title = item.fields["title"] ?? item.key;
      const published = feedDate(item.fields["pubDate"]) ?? context.today;
      const matched = (fields as string[]).some((field) =>
        matchers.some((matcher) => matcher.test(item.fields[field] ?? "")),
      );
      const raise = matched && published >= cutoff;
      const link =
        item.fields["link"] && isOfficialUrl(source.country_code, item.fields["link"])
          ? item.fields["link"]
          : source.source_url;
      const type = typeField ? (item.fields[typeField] ?? "") : "";
      const instrumentType: InstrumentType = /verordnung|real decreto|orden\b/i.test(type || title)
        ? "statutory_instrument"
        : /gesetz|^ley\b/i.test(type || title)
          ? "statute"
          : "gazette_publication";
      const reference =
        (referenceField ? item.fields[referenceField] : "") ||
        (referencePattern
          ? referencePattern.exec(Object.values(item.fields).join(" "))?.[1]
          : undefined) ||
        item.key;

      snapshots.push({
        documentKey: item.key,
        title,
        url: link,
        versionMarker: published,
        changed: raise,
        instrumentType,
        metadata: { published, matched: matched ? "yes" : "no", reference, type },
      });
      if (!raise) continue;

      entries.push({
        externalId: `rss:${shortHash(item.key)}`,
        ruleKey: null,
        topic: source.source_name,
        title,
        description: `Published in ${source.source_name} on ${published}${
          type ? ` (${type})` : ""
        }. Flagged as possibly employment-related by its subject and title. Retrieved from the official feed; it has not been analysed against contracts and opens no issues on its own.`,
        sourceReference: reference,
        severity: "low",
        requirements: [],
        publicationDate: published,
        effectiveDate: null,
        changeKind: "update",
        verificationStatus: "retrieved",
        instrumentType,
        officialIdentifier: reference,
        provision: reference,
        sourceUrl: link,
        subdivisionScope: null,
        jurisdictionLevel: "national",
        verifiedAt: null,
      });
    }

    return { outcome: "ok", entries, snapshots, documentsChecked: items.length };
  },
};

const CONNECTORS: Record<string, SourceConnector> = {
  static_feed: staticFeedConnector,
  manual: manualConnector,
  federal_register_api: federalRegisterConnector,
  ecfr_versioner: ecfrConnector,
  govuk_content_api: govukConnector,
  http_json: httpJsonConnector,
  gii_xml: giiConnector,
  boe_consolidated: boeConsolidatedConnector,
  bwb_manifest: bwbManifestConnector,
  eurlex_cellar: cellarConnector,
  rss_feed: rssFeedConnector,
};

export function getConnector(kind: string): SourceConnector {
  const connector = CONNECTORS[kind];
  if (!connector) throw new SourceCheckError(`Unknown connector "${kind}"`);
  return connector;
}
