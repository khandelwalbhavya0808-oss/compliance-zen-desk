/**
 * Database driver.
 *
 * The rest of the server talks to the `Database` interface below, never to a
 * concrete client. Today it is backed by SQLite (Node's built-in `node:sqlite`,
 * so the product runs with no external service to install); swapping in Postgres
 * or D1 later means providing another implementation of this interface, not
 * touching the domain layer.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { env } from "../core/env";
import { logger } from "../core/logger";
import { MIGRATIONS } from "./schema";

export type SqlValue = string | number | null | Uint8Array;
/** Shape returned by the driver before it is cast to a typed row interface. */
export type Row = Record<string, unknown>;

export interface Database {
  all<T>(sql: string, params?: SqlValue[]): T[];
  get<T>(sql: string, params?: SqlValue[]): T | undefined;
  run(sql: string, params?: SqlValue[]): { changes: number };
  transaction<T>(fn: () => T): T;
}

class SqliteDatabase implements Database {
  private depth = 0;

  constructor(private readonly db: DatabaseSync) {}

  all<T>(sql: string, params: SqlValue[] = []): T[] {
    return this.db.prepare(sql).all(...params) as unknown as T[];
  }

  get<T>(sql: string, params: SqlValue[] = []): T | undefined {
    return this.db.prepare(sql).get(...params) as unknown as T | undefined;
  }

  run(sql: string, params: SqlValue[] = []) {
    const result = this.db.prepare(sql).run(...params);
    return { changes: Number(result.changes) };
  }

  /**
   * Nested calls join the outer transaction rather than opening a second one —
   * the compliance pipeline composes several domain writes that each want
   * atomicity on their own.
   */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth = 1;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  exec(sql: string) {
    this.db.exec(sql);
  }
}

function openDatabase(): SqliteDatabase {
  let location = env.databaseUrl;
  if (location !== ":memory:") {
    try {
      mkdirSync(dirname(location), { recursive: true });
    } catch (error) {
      logger.warn("db.mkdir_failed_using_memory", error);
      location = ":memory:";
    }
  }

  const raw = new DatabaseSync(location);
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("PRAGMA busy_timeout = 5000");
  return new SqliteDatabase(raw);
}

function migrate(db: SqliteDatabase): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(
    db.all<{ id: string }>("SELECT id FROM schema_migrations").map((row) => row.id),
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    db.transaction(() => {
      for (const statement of migration.statements) db.exec(statement);
      db.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [
        migration.id,
        new Date().toISOString(),
      ]);
    });
    logger.info("db.migration_applied", { id: migration.id });
  }
}

let instance: Database | undefined;

export function getDb(): Database {
  if (!instance) {
    const db = openDatabase();
    migrate(db);
    instance = db;
  }
  return instance;
}

/** Test/seed helper: drops the in-process handle so the next call re-opens. */
export function resetDbHandle(): void {
  instance = undefined;
}
