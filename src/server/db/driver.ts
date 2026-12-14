/**
 * Database driver.
 *
 * The rest of the server talks to the asynchronous `Database` interface below,
 * never to a concrete client. Two backends implement it:
 *
 *   - Postgres (`DATABASE_URL=postgres://…`): production, e.g. Supabase. Uses a
 *     `pg` connection pool. The same backend also runs on PGlite (Postgres
 *     compiled to WebAssembly, `DATABASE_URL=pglite://memory`) for tests.
 *   - SQLite (a file path or `:memory:`): local development and tests, through
 *     Node's built-in `node:sqlite`, so the product still runs with nothing to
 *     install.
 *
 * SQL is written once. Placeholders are `?` everywhere and translated to `$n`
 * for Postgres; the few dialect differences are kept to statements both
 * engines accept (`INSERT … ON CONFLICT`, ISO dates as text).
 *
 * Transactions are scoped with AsyncLocalStorage: inside `transaction()`,
 * every `getDb()` call — however deep — runs on the transaction's connection,
 * and nested calls join the outer transaction.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { env } from "../core/env";
import { logger } from "../core/logger";
import { MIGRATIONS, type Migration } from "./schema";

export type SqlValue = string | number | null | Uint8Array;
/** Shape returned by the driver before it is cast to a typed row interface. */
export type Row = Record<string, unknown>;
export type Dialect = "sqlite" | "postgres";

export interface Database {
  readonly dialect: Dialect;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  get<T>(sql: string, params?: SqlValue[]): Promise<T | undefined>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
}

/** What a backend runs statements on: the shared connection, or a transaction's. */
interface Executor {
  all<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  run(sql: string, params: SqlValue[]): Promise<{ changes: number }>;
  /** Raw statement(s) with no parameters — migrations only. */
  exec(sql: string): Promise<void>;
}

interface Backend {
  readonly dialect: Dialect;
  readonly executor: Executor;
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/* ------------------------------------------------------------- SQLite --- */

/**
 * One synchronous connection. A transaction holds it exclusively: statements
 * from other requests wait until it commits, so an `await` inside a transaction
 * can never let unrelated work slip into it.
 */
class SqliteBackend implements Backend {
  readonly dialect = "sqlite" as const;
  private active: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: DatabaseSync) {}

  private direct: Executor = {
    all: async <T>(sql: string, params: SqlValue[]) =>
      this.db.prepare(sql).all(...params) as unknown as T[],
    run: async (sql: string, params: SqlValue[]) => ({
      changes: Number(this.db.prepare(sql).run(...params).changes),
    }),
    exec: async (sql: string) => {
      this.db.exec(sql);
    },
  };

  private async idle(): Promise<void> {
    while (this.active) await this.active;
  }

  readonly executor: Executor = {
    all: async <T>(sql: string, params: SqlValue[]) => {
      await this.idle();
      return this.direct.all<T>(sql, params);
    },
    run: async (sql: string, params: SqlValue[]) => {
      await this.idle();
      return this.direct.run(sql, params);
    },
    exec: async (sql: string) => {
      await this.idle();
      return this.direct.exec(sql);
    },
  };

  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.idle();
      let release: () => void = () => undefined;
      this.active = new Promise<void>((resolve) => {
        release = resolve;
      });
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(this.direct);
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      } finally {
        this.active = null;
        release();
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

async function openSqlite(location: string): Promise<Backend> {
  const { DatabaseSync } = await import("node:sqlite");
  let path = location;
  if (path !== ":memory:") {
    try {
      mkdirSync(dirname(path), { recursive: true });
    } catch (error) {
      logger.warn("db.mkdir_failed_using_memory", error);
      path = ":memory:";
    }
  }
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL");
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec("PRAGMA busy_timeout = 5000");
  return new SqliteBackend(raw);
}

/* ----------------------------------------------------------- Postgres --- */

/** `?` → `$1…$n`, leaving quoted literals and identifiers untouched. */
export function toPostgresPlaceholders(sql: string): string {
  let index = 0;
  let out = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i] as string;
    if (quote) {
      out += char;
      if (char === quote) {
        // A doubled quote is an escaped quote inside the literal.
        if (sql[i + 1] === quote) {
          out += quote;
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      out += char;
    } else if (char === "?") {
      index += 1;
      out += `$${index}`;
    } else {
      out += char;
    }
  }
  return out;
}

/** The schema is written for SQLite; these are the only type names Postgres spells differently. */
export function toPostgresDdl(sql: string): string {
  return sql.replace(/\bBLOB\b/g, "BYTEA").replace(/\bREAL\b/g, "DOUBLE PRECISION");
}

interface PgQueryable {
  query(
    text: string,
    params?: unknown[],
  ): Promise<{ rows: Row[]; rowCount?: number | null; affectedRows?: number }>;
}

/** The small part of a Postgres client the backend needs: `pg` and PGlite both fit it. */
export interface PgDriver extends PgQueryable {
  transaction<T>(fn: (client: PgQueryable) => Promise<T>): Promise<T>;
  /** Multi-statement SQL without parameters. */
  execRaw(sql: string, client?: PgQueryable): Promise<void>;
  end(): Promise<void>;
}

function normalizeRow(row: Row): Row {
  for (const key of Object.keys(row)) {
    const value = row[key];
    if (typeof value === "bigint") row[key] = Number(value);
  }
  return row;
}

function pgExecutor(driver: PgDriver, client: PgQueryable): Executor {
  return {
    all: async <T>(sql: string, params: SqlValue[]) => {
      const result = await client.query(toPostgresPlaceholders(sql), params);
      return result.rows.map(normalizeRow) as unknown as T[];
    },
    run: async (sql: string, params: SqlValue[]) => {
      const result = await client.query(toPostgresPlaceholders(sql), params);
      return { changes: Number(result.rowCount ?? result.affectedRows ?? 0) };
    },
    exec: (sql: string) => driver.execRaw(sql, client),
  };
}

class PostgresBackend implements Backend {
  readonly dialect = "postgres" as const;
  readonly executor: Executor;

  constructor(private readonly driver: PgDriver) {
    this.executor = pgExecutor(driver, driver);
  }

  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    return this.driver.transaction((client) => fn(pgExecutor(this.driver, client)));
  }

  close(): Promise<void> {
    return this.driver.end();
  }
}

function sslOptions(url: string): false | { rejectUnauthorized: boolean; ca?: string } {
  if (/[?&]sslmode=disable\b/.test(url)) return false;
  if (env.databaseSslCa) return { rejectUnauthorized: true, ca: env.databaseSslCa };
  const host = new URL(url).hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return false;
  // Encrypted. Supply DATABASE_SSL_CA (Supabase's CA certificate) to verify
  // the server as well; until then this is logged at startup.
  logger.warn("db.ssl_unverified", {
    hint: "Set DATABASE_SSL_CA to verify the database certificate",
  });
  return { rejectUnauthorized: false };
}

async function openPg(url: string): Promise<PgDriver> {
  const pg = await import("pg");
  const { Pool, types } = pg.default ?? pg;
  // Counts and sums arrive as strings by default; the domain layer expects numbers.
  types.setTypeParser(20, (value: string) => Number(value)); // int8
  types.setTypeParser(1700, (value: string) => Number(value)); // numeric

  const pool = new Pool({
    connectionString: url.replace(/[?&]sslmode=[^&]*/g, ""),
    ssl: sslOptions(url),
    max: env.databasePoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (error: Error) => logger.error("db.pool_error", { message: error.message }));

  return {
    query: (text, params) => pool.query(text, params),
    async transaction<T>(fn: (client: PgQueryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async execRaw(sql, client) {
      await (client ?? pool).query(sql);
    },
    end: () => pool.end(),
  };
}

async function openPglite(): Promise<PgDriver> {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite({
    parsers: { 20: (value: string) => Number(value), 1700: (value: string) => Number(value) },
  });
  type Tx = {
    query: (
      text: string,
      params?: unknown[],
    ) => Promise<{ rows: unknown[]; affectedRows?: number }>;
    exec: (sql: string) => Promise<unknown>;
  };
  const asQueryable = (target: Tx): PgQueryable => ({
    query: async (text, params) => {
      const result = await target.query(text, params);
      return { rows: result.rows as Row[], affectedRows: result.affectedRows ?? 0 };
    },
  });
  const execTargets = new WeakMap<PgQueryable, Tx>();
  const base = asQueryable(db as unknown as Tx);
  execTargets.set(base, db as unknown as Tx);

  return {
    query: base.query,
    async transaction<T>(fn: (client: PgQueryable) => Promise<T>): Promise<T> {
      return db.transaction(async (tx) => {
        const client = asQueryable(tx as unknown as Tx);
        execTargets.set(client, tx as unknown as Tx);
        return fn(client);
      });
    },
    async execRaw(sql, client) {
      const target = (client && execTargets.get(client)) ?? (db as unknown as Tx);
      await target.exec(sql);
    },
    end: () => db.close(),
  };
}

/* ---------------------------------------------------------- migrations --- */

/**
 * Supabase serves every table in the public schema through its REST API to
 * anyone with the project's anon key. Kindred never uses that API, so every
 * table gets row-level security with no policies (the app connects as the
 * table owner, which bypasses RLS) and the API roles lose their grants. Run on
 * every start, so tables added later are covered too.
 */
const LOCK_DOWN_PUBLIC_API = `
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.tablename);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t.tablename);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', t.tablename);
    END IF;
  END LOOP;
END $$;`;

async function migrate(backend: Backend, migrations: Migration[] = MIGRATIONS): Promise<void> {
  await backend.executor.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);

  const applied = new Set(
    (await backend.executor.all<{ id: string }>("SELECT id FROM schema_migrations", [])).map(
      (row) => row.id,
    ),
  );

  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    await backend.transaction(async (tx) => {
      for (const statement of migration.statements) {
        await tx.exec(backend.dialect === "postgres" ? toPostgresDdl(statement) : statement);
      }
      await tx.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [
        migration.id,
        new Date().toISOString(),
      ]);
    });
    logger.info("db.migration_applied", { id: migration.id, dialect: backend.dialect });
  }

  if (backend.dialect === "postgres") await backend.executor.exec(LOCK_DOWN_PUBLIC_API);
}

/* --------------------------------------------------------------- facade --- */

export function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//i.test(url) || url.startsWith("pglite:");
}

async function openBackend(url: string): Promise<Backend> {
  if (url.startsWith("pglite:")) return new PostgresBackend(await openPglite());
  if (/^postgres(ql)?:\/\//i.test(url)) return new PostgresBackend(await openPg(url));
  return openSqlite(url);
}

const scope = new AsyncLocalStorage<{ backend: Backend; executor: Executor }>();

class DatabaseHandle implements Database {
  readonly dialect: Dialect;

  constructor(
    private readonly ready: Promise<Backend>,
    url: string,
  ) {
    this.dialect = isPostgresUrl(url) ? "postgres" : "sqlite";
  }

  private async executor(): Promise<Executor> {
    const backend = await this.ready;
    const current = scope.getStore();
    return current && current.backend === backend ? current.executor : backend.executor;
  }

  async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return (await this.executor()).all<T>(sql, params);
  }

  async get<T>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
    const rows = await (await this.executor()).all<T>(sql, params);
    return rows[0];
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    return (await this.executor()).run(sql, params);
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const backend = await this.ready;
    const current = scope.getStore();
    if (current && current.backend === backend) return fn();
    return backend.transaction((executor) => scope.run({ backend, executor }, fn));
  }

  async close(): Promise<void> {
    await (await this.ready).close();
  }
}

let instance: DatabaseHandle | undefined;

async function openAndMigrate(): Promise<Backend> {
  const backend = await openBackend(env.databaseUrl);
  // Supabase's transaction pooler is fine for queries; DDL may use the direct
  // connection when one is configured.
  if (env.databaseMigrationUrl && backend.dialect === "postgres") {
    const migrator = await openBackend(env.databaseMigrationUrl);
    try {
      await migrate(migrator);
    } finally {
      await migrator.close();
    }
  } else {
    await migrate(backend);
  }
  return backend;
}

/**
 * Returns the process-wide handle immediately; the connection opens and the
 * migrations run on first use, and every statement waits for that.
 */
export function getDb(): Database {
  if (!instance) instance = new DatabaseHandle(openAndMigrate(), env.databaseUrl);
  return instance;
}

/** Test/seed helper: closes and drops the handle so the next call re-opens. */
export async function resetDbHandle(): Promise<void> {
  const current = instance;
  instance = undefined;
  if (current) await current.close().catch(() => undefined);
}
