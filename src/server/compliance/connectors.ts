/**
 * Regulatory source connectors.
 *
 * A connector turns whatever a source publishes into `NormalizedEntry`. The
 * monitor knows nothing else about it, so an RSS reader, an official-gazette
 * scraper or a paid legal-data API can be added without touching the pipeline.
 *
 * `static_feed` is the connector the MVP ships with: it serves the curated feed
 * bundled with each jurisdiction pack, filtered by publication date, which is
 * how a real feed behaves on a scheduled check.
 */
import { logger } from "../core/logger";
import { getPack } from "./registry";
import type { FeedEntry } from "./rules";

export interface NormalizedEntry {
  externalId: string;
  ruleKey: string;
  topic: string;
  title: string;
  description: string;
  sourceReference: string;
  severity: "high" | "medium" | "low";
  requirements: string[];
  publicationDate: string;
  effectiveDate: string;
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

export interface SourceConnector {
  readonly kind: string;
  fetchEntries(source: SourceRecord): Promise<NormalizedEntry[]>;
}

function isoDay(offsetDays: number): string {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

export function normalizeFeedEntry(entry: FeedEntry): NormalizedEntry {
  return {
    externalId: entry.externalId,
    ruleKey: entry.ruleKey,
    topic: entry.topic,
    title: entry.title,
    description: entry.description,
    sourceReference: entry.sourceReference,
    severity: entry.severity,
    requirements: entry.requirements,
    publicationDate: isoDay(-entry.publishedDaysAgo),
    effectiveDate: isoDay(entry.effectiveInDays),
  };
}

const staticFeedConnector: SourceConnector = {
  kind: "static_feed",
  async fetchEntries(source) {
    const pack = getPack(source.country_code);
    if (!pack) return [];
    const definition = pack.sources.find((s) => s.sourceName === source.source_name);
    if (!definition) return [];

    const today = isoDay(0);
    // A source only serves what it has actually published by now.
    return definition.entries
      .map(normalizeFeedEntry)
      .filter((entry) => entry.publicationDate <= today);
  },
};

interface HttpFeedPayload {
  entries?: unknown;
}

/**
 * Reads a JSON feed of the same shape a curated legal-data provider would
 * expose. Unreachable or malformed sources degrade to "no entries" and are
 * recorded on the monitoring run rather than failing the whole check.
 */
const httpJsonConnector: SourceConnector = {
  kind: "http_json",
  async fetchEntries(source) {
    try {
      const response = await fetch(source.source_url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`source responded ${response.status}`);

      const payload = (await response.json()) as HttpFeedPayload;
      const raw = Array.isArray(payload.entries) ? payload.entries : [];
      return raw.flatMap((item) => {
        const entry = item as Partial<NormalizedEntry>;
        if (!entry.externalId || !entry.ruleKey || !entry.title) return [];
        return [
          {
            externalId: entry.externalId,
            ruleKey: entry.ruleKey,
            topic: entry.topic ?? "Regulatory update",
            title: entry.title,
            description: entry.description ?? "",
            sourceReference: entry.sourceReference ?? source.source_name,
            severity: entry.severity ?? "medium",
            requirements: Array.isArray(entry.requirements) ? entry.requirements : [],
            publicationDate: entry.publicationDate ?? isoDay(0),
            effectiveDate: entry.effectiveDate ?? isoDay(30),
          } satisfies NormalizedEntry,
        ];
      });
    } catch (error) {
      logger.warn("monitor.source_unreachable", { source: source.source_name, kind: "http_json" });
      void error;
      return [];
    }
  },
};

const CONNECTORS: Record<string, SourceConnector> = {
  static_feed: staticFeedConnector,
  http_json: httpJsonConnector,
};

export function getConnector(kind: string): SourceConnector {
  return CONNECTORS[kind] ?? staticFeedConnector;
}
