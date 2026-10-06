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

export const env = {
  nodeEnv: NODE_ENV,
  isProduction: NODE_ENV === "production",

  /** SQLite file location. `:memory:` is used when a filesystem is unavailable. */
  databaseUrl: read("DATABASE_URL") ?? ".data/kindred.db",

  /**
   * Key used to derive the document encryption key and to sign session tokens.
   * A deterministic development fallback keeps the demo working out of the box;
   * production refuses to start without a real value (see assertProductionConfig).
   */
  appSecret: read("APP_SECRET") ?? "kindred-development-secret-do-not-use-in-production",

  anthropicApiKey: read("ANTHROPIC_API_KEY"),
  anthropicModel: read("ANTHROPIC_MODEL") ?? "claude-sonnet-5",

  /** SMTP-less by default: mail is written to the outbox table and logged. */
  emailFrom: read("EMAIL_FROM") ?? "compliance@kindred.example",
  emailWebhookUrl: read("EMAIL_WEBHOOK_URL"),

  maxUploadBytes: Number(read("MAX_UPLOAD_BYTES") ?? 10 * 1024 * 1024),

  /** Seeds the demo organisation on first boot. */
  seedDemoData: (read("SEED_DEMO_DATA") ?? "true") === "true",
} as const;

export function assertProductionConfig(): string[] {
  const problems: string[] = [];
  if (env.isProduction) {
    if (env.appSecret.startsWith("kindred-development-secret"))
      problems.push("APP_SECRET is not set");
  }
  return problems;
}
