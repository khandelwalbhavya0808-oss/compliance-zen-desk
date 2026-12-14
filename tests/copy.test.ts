/**
 * The SQLite → Postgres copy used to move an existing installation onto
 * Supabase. Source: a fresh SQLite database with the real schema. Target:
 * PGlite with the same migrations. Runs under both test configurations.
 */
import { DatabaseSync } from "node:sqlite";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { MIGRATIONS } from "@/server/db/schema";
import { toPostgresDdl } from "@/server/db/driver";
import { copySqliteToPostgres, type CopyTarget } from "@/server/db/copy";

let source: DatabaseSync;
let pglite: PGlite;
let target: CopyTarget;

const NOW = "2026-10-25T09:00:00.000Z";

beforeAll(async () => {
  source = new DatabaseSync(":memory:");
  source.exec("CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  for (const migration of MIGRATIONS) {
    for (const statement of migration.statements) source.exec(statement);
    source.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(migration.id, NOW);
  }
  source
    .prepare(
      `INSERT INTO organizations (id, name, slug, plan, is_demo, created_at, updated_at)
       VALUES ('org_a', 'Acme', 'acme', 'trial', 0, ?, ?)`,
    )
    .run(NOW, NOW);
  source
    .prepare(
      `INSERT INTO users (id, organization_id, name, email, role, status, created_at, updated_at)
       VALUES ('usr_a', 'org_a', 'Ada', 'ada@acme.example', 'owner', 'active', ?, ?)`,
    )
    .run(NOW, NOW);
  source
    .prepare(
      `INSERT INTO documents (id, organization_id, filename, mime_type, byte_size, checksum, storage_key, created_at)
       VALUES ('doc_a', 'org_a', 'contract.pdf', 'application/pdf', 4, 'abc', 'org_a/doc_a', ?)`,
    )
    .run(NOW);
  source
    .prepare("INSERT INTO document_blobs (storage_key, iv, data) VALUES (?, ?, ?)")
    .run("org_a/doc_a", new Uint8Array(12).fill(7), new Uint8Array([1, 2, 3, 4, 5]));

  pglite = new PGlite();
  await pglite.exec(
    "CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  for (const migration of MIGRATIONS) {
    for (const statement of migration.statements) await pglite.exec(toPostgresDdl(statement));
    await pglite.query("INSERT INTO schema_migrations VALUES ($1, $2)", [migration.id, NOW]);
  }
  target = {
    query: async (text, params) => {
      const result = await pglite.query(text, params);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        affectedRows: result.affectedRows ?? 0,
      };
    },
  };
});

describe("SQLite to Postgres copy", () => {
  it("copies rows in foreign-key order, including binary contract data", async () => {
    const report = await copySqliteToPostgres(source, target);
    expect(report["organizations"]).toEqual({ read: 1, inserted: 1 });
    expect(report["users"]).toEqual({ read: 1, inserted: 1 });
    expect(report["documents"]).toEqual({ read: 1, inserted: 1 });
    expect(report["document_blobs"]).toEqual({ read: 1, inserted: 1 });

    const blob = await pglite.query<{ data: Uint8Array }>(
      "SELECT data FROM document_blobs WHERE storage_key = 'org_a/doc_a'",
    );
    expect(Array.from(blob.rows[0]?.data ?? [])).toEqual([1, 2, 3, 4, 5]);
  });

  it("is safe to re-run: nothing is inserted twice or overwritten", async () => {
    await pglite.query(
      "UPDATE organizations SET name = 'Acme (renamed in target)' WHERE id = 'org_a'",
    );
    const report = await copySqliteToPostgres(source, target);
    expect(Object.values(report).every((entry) => entry.inserted === 0)).toBe(true);
    const org = await pglite.query<{ name: string }>(
      "SELECT name FROM organizations WHERE id = 'org_a'",
    );
    expect(org.rows[0]?.name).toBe("Acme (renamed in target)");
  });

  it("moves contract files to storage as the same ciphertext when an uploader is given", async () => {
    const uploads = new Map<string, Uint8Array>();
    const report = await copySqliteToPostgres(source, target, {
      uploadBlob: async (key, sealed) => {
        uploads.set(key, sealed);
      },
    });
    expect(report["document_blobs"]?.uploaded).toBe(1);
    const sealed = uploads.get("org_a/doc_a");
    // IV (12 bytes) followed by the stored ciphertext: the Supabase store's format.
    expect(Array.from(sealed ?? [])).toEqual([...new Array<number>(12).fill(7), 1, 2, 3, 4, 5]);
  });

  it("refuses a target that has not been migrated", async () => {
    const empty = new PGlite();
    await empty.exec(
      "CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
    );
    await expect(
      copySqliteToPostgres(source, {
        query: async (text, params) => {
          const result = await empty.query(text, params);
          return { rows: result.rows as Array<Record<string, unknown>> };
        },
      }),
    ).rejects.toThrow(/missing migrations/);
  });
});
