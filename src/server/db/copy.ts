/**
 * Copies a Kindred SQLite database into Postgres (e.g. Supabase).
 *
 * Used once, when moving an existing installation. The target must already be
 * migrated (start the app against it once, or run any command that opens the
 * database). Rows are inserted table by table in foreign-key order with
 * `ON CONFLICT DO NOTHING`, so the copy can be re-run safely after an
 * interruption and never overwrites rows already in the target.
 *
 * Contract files: rows in `document_blobs` are already AES-256-GCM ciphertext
 * in the same format the Supabase store uses (IV ‖ ciphertext ‖ tag), so when
 * an uploader is supplied they are moved to the bucket as-is — no decryption,
 * and the encryption key is not needed by this tool.
 *
 * Dependency-free on purpose (node built-ins and types only), so the command
 * in `scripts/` can run it directly with Node.
 */
import type { DatabaseSync } from "node:sqlite";

export interface CopyTarget {
  query(
    text: string,
    params?: unknown[],
  ): Promise<{
    rows: Array<Record<string, unknown>>;
    rowCount?: number | null;
    affectedRows?: number;
  }>;
}

export type BlobUploader = (storageKey: string, sealed: Uint8Array) => Promise<void>;

/** Parents before children, so every foreign key resolves. */
export const COPY_ORDER = [
  "organizations",
  "users",
  "sessions",
  "auth_tokens",
  "countries",
  "employment_entities",
  "employees",
  "documents",
  "document_blobs",
  "contracts",
  "contract_versions",
  "contract_sections",
  "regulatory_sources",
  "regulatory_changes",
  "monitoring_runs",
  "source_checks",
  "source_documents",
  "compliance_issues",
  "ai_drafts",
  "reviews",
  "notifications",
  "notification_preferences",
  "email_outbox",
  "audit_logs",
  "demo_requests",
] as const;

export interface CopyReport {
  [table: string]: { read: number; inserted: number; uploaded?: number };
}

function toPgValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "bigint") return Number(value);
  return value;
}

export async function copySqliteToPostgres(
  source: DatabaseSync,
  target: CopyTarget,
  options: {
    uploadBlob?: BlobUploader | undefined;
    log?: ((line: string) => void) | undefined;
  } = {},
): Promise<CopyReport> {
  const log = options.log ?? (() => undefined);
  const report: CopyReport = {};

  const sourceMigrations = source
    .prepare("SELECT id FROM schema_migrations ORDER BY id")
    .all()
    .map((row) => String((row as { id: string }).id));
  const targetMigrations = new Set(
    (await target.query("SELECT id FROM schema_migrations")).rows.map((row) => String(row["id"])),
  );
  const missing = sourceMigrations.filter((id) => !targetMigrations.has(id));
  if (missing.length > 0) {
    throw new Error(
      `The target database is missing migrations ${missing.join(", ")}. Start the app against it once so it migrates, then re-run the copy.`,
    );
  }

  for (const table of COPY_ORDER) {
    const exists = source
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) continue;

    const targetColumns = new Set(
      (
        await target.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1",
          [table],
        )
      ).rows.map((row) => String(row["column_name"])),
    );
    const rows = source.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, unknown>>;
    const entry: CopyReport[string] = { read: rows.length, inserted: 0 };
    report[table] = entry;

    if (table === "document_blobs" && options.uploadBlob) {
      entry.uploaded = 0;
      for (const row of rows) {
        const iv = row["iv"] as Uint8Array;
        const data = row["data"] as Uint8Array;
        await options.uploadBlob(
          String(row["storage_key"]),
          new Uint8Array(Buffer.concat([iv, data])),
        );
        entry.uploaded += 1;
      }
      log(`${table}: ${entry.uploaded} file(s) uploaded to storage`);
      continue;
    }

    for (const row of rows) {
      const columns = Object.keys(row).filter((column) => targetColumns.has(column));
      if (columns.length === 0) continue;
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
      const result = await target.query(
        `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
        columns.map((column) => toPgValue(row[column])),
      );
      entry.inserted += Number(result.rowCount ?? result.affectedRows ?? 0);
    }
    log(`${table}: ${entry.inserted} of ${entry.read} row(s) inserted`);
  }

  return report;
}
