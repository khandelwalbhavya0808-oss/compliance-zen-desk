/**
 * Copies an existing Kindred SQLite database into Postgres (e.g. Supabase).
 *
 *   node scripts/copy-sqlite-to-postgres.ts .data/kindred.db
 *
 * Reads the target from DATABASE_MIGRATION_URL (preferred, the direct
 * connection) or DATABASE_URL. When SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * are set, contract files are moved to the DOCUMENT_BUCKET bucket instead of
 * the target's document_blobs table. Safe to re-run: existing rows are kept.
 *
 * Start the app against the target once before running this, so the schema
 * exists. Requires Node 24 (runs TypeScript directly).
 */
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

import { copySqliteToPostgres } from "../src/server/db/copy.ts";

const sourcePath = process.argv[2];
const targetUrl = process.env["DATABASE_MIGRATION_URL"] ?? process.env["DATABASE_URL"];
if (!sourcePath || !targetUrl || !/^postgres(ql)?:\/\//.test(targetUrl)) {
  console.error(
    "Usage: DATABASE_URL=postgres://… node scripts/copy-sqlite-to-postgres.ts <path-to-sqlite-file>",
  );
  process.exit(1);
}

const supabaseUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
const bucket = process.env["DOCUMENT_BUCKET"] ?? "contracts";

const uploadBlob =
  supabaseUrl && serviceRoleKey
    ? async (storageKey: string, sealed: Uint8Array) => {
        const path = storageKey.split("/").map(encodeURIComponent).join("/");
        const response = await fetch(
          `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${path}`,
          {
            method: "POST",
            headers: {
              authorization: `Bearer ${serviceRoleKey}`,
              apikey: serviceRoleKey,
              "content-type": "application/octet-stream",
              "x-upsert": "true",
            },
            body: new Uint8Array(sealed),
          },
        );
        if (!response.ok)
          throw new Error(`Upload of ${storageKey} failed: HTTP ${response.status}`);
      }
    : undefined;

const source = new DatabaseSync(sourcePath, { readOnly: true });
const ca = process.env["DATABASE_SSL_CA"]?.replace(/\n/g, "\n");
const client = new pg.Client({
  connectionString: targetUrl.replace(/[?&]sslmode=[^&]*/g, ""),
  ssl: /localhost|127\.0\.0\.1/.test(targetUrl)
    ? false
    : ca
      ? { ca, rejectUnauthorized: true }
      : { rejectUnauthorized: false },
});

await client.connect();
try {
  const report = await copySqliteToPostgres(source, client, {
    uploadBlob,
    log: (line) => console.log(line),
  });
  const totals = Object.values(report).reduce(
    (sum, entry) => ({ read: sum.read + entry.read, inserted: sum.inserted + entry.inserted }),
    { read: 0, inserted: 0 },
  );
  console.log(`Done: ${totals.inserted} of ${totals.read} rows inserted.`);
} finally {
  await client.end();
  source.close();
}
