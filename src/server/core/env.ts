/**
 * Server configuration. Everything is optional so the product runs immediately
 * for a demo, but each value can be supplied through the environment for a real
 * deployment.
 */

function read(name: string): string | undefined {
  const value = typeof process !== "undefined" ? process.env[name] : undefined;
  return value && value.length > 0 ? value : undefined;
}

const NODE_ENV = read("NODE_ENV") ?? "development";
const DATABASE_URL = read("DATABASE_URL") ?? ".data/kindred.db";
const SUPABASE_URL = read("SUPABASE_URL");
const APP_SECRET = read("APP_SECRET");
const SEED_DEMO_DATA = read("SEED_DEMO_DATA");

const DEVELOPMENT_SECRET = "kindred-development-secret-do-not-use-in-production";

/**
 * True when any strong signal says this is a real deployment, so no single
 * variable is load-bearing: NODE_ENV=production, a Postgres DATABASE_URL, or a
 * Supabase URL. A host that forgets NODE_ENV but points at Supabase is still
 * treated as production for the safety defaults below. A plain local
 * `npm run dev` (SQLite file, nothing else set) is not production-like.
 */
const IS_PRODUCTION_LIKE =
  NODE_ENV === "production" || /^postgres(ql)?:\/\//i.test(DATABASE_URL) || Boolean(SUPABASE_URL);

export const env = {
  nodeEnv: NODE_ENV,
  isProduction: NODE_ENV === "production",
  /** See IS_PRODUCTION_LIKE. Use this for any default that must fail closed. */
  isProductionLike: IS_PRODUCTION_LIKE,

  /**
   * `postgres://…` (production, e.g. Supabase's pooled connection string), a
   * SQLite file path or `:memory:` (local development and tests), or
   * `pglite://memory` (Postgres in-process, for tests).
   */
  databaseUrl: DATABASE_URL,
  /** Optional direct (non-pooled) Postgres connection used only for migrations. */
  databaseMigrationUrl: read("DATABASE_MIGRATION_URL"),
  /** PEM certificate used to verify the Postgres server (Supabase publishes one per project). */
  // Hosts that store env vars on one line often turn newlines into "\n".
  databaseSslCa: read("DATABASE_SSL_CA")?.replace(/\\n/g, "\n"),
  databasePoolMax: Number(read("DATABASE_POOL_MAX") ?? 10),

  /** Supabase Storage for contract files. Without both, files stay in the database. */
  supabaseUrl: SUPABASE_URL,
  supabaseServiceRoleKey: read("SUPABASE_SERVICE_ROLE_KEY"),
  documentBucket: read("DOCUMENT_BUCKET") ?? "contracts",

  /** Whether a real APP_SECRET was provided (not missing, not the development value). */
  appSecretConfigured: Boolean(APP_SECRET) && !APP_SECRET?.startsWith("kindred-development-secret"),

  /**
   * Key used to derive the document encryption key and to sign session tokens.
   * Locally, a deterministic development fallback keeps the demo working out of
   * the box. In a production-like deployment the fallback is refused here, at
   * the point of use: anything that would encrypt a contract or sign a session
   * throws instead, whatever NODE_ENV says. Separately, in production
   * `assertProductionConfig` reports the missing secret and the bootstrap
   * (`enforceStartupConfig`) refuses every request before the database is
   * opened.
   */
  get appSecret(): string {
    if (IS_PRODUCTION_LIKE && !this.appSecretConfigured) {
      throw new Error(
        "APP_SECRET must be set to a real secret in a production-like deployment; the development fallback is refused.",
      );
    }
    return APP_SECRET ?? DEVELOPMENT_SECRET;
  },

  anthropicApiKey: read("ANTHROPIC_API_KEY"),
  anthropicModel: read("ANTHROPIC_MODEL") ?? "claude-sonnet-5",

  /** SMTP-less by default: mail is written to the outbox table and logged. */
  emailFrom: read("EMAIL_FROM") ?? "compliance@kindred.example",
  emailWebhookUrl: read("EMAIL_WEBHOOK_URL"),

  maxUploadBytes: Number(read("MAX_UPLOAD_BYTES") ?? 10 * 1024 * 1024),

  /**
   * Shared secret for POST /api/monitoring/run, the endpoint an external
   * scheduler calls. Unset, the endpoint refuses every request.
   */
  monitorTriggerSecret: read("MONITOR_TRIGGER_SECRET"),

  /**
   * Seeds the demo organisation (users with a password committed to this repo)
   * on first boot. On by default locally; in a production-like deployment only
   * with an explicit SEED_DEMO_DATA=true.
   */
  seedDemoData: IS_PRODUCTION_LIKE
    ? SEED_DEMO_DATA === "true"
    : (SEED_DEMO_DATA ?? "true") === "true",
} as const;

export function assertProductionConfig(): string[] {
  const problems: string[] = [];
  if (env.isProduction) {
    // Reads the configured flag, not the getter, which would throw here.
    if (!env.appSecretConfigured) problems.push("APP_SECRET is not set");
    if (!/^postgres(ql)?:\/\//i.test(env.databaseUrl))
      problems.push(
        "DATABASE_URL is not a Postgres connection string; production data would sit on local disk",
      );
    if (!env.supabaseUrl || !env.supabaseServiceRoleKey)
      problems.push(
        "Supabase Storage is not configured; contract files would be stored in the database",
      );
  }
  return problems;
}
