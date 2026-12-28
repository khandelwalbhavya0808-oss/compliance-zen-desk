/**
 * Application bootstrap.
 *
 * Runs once per process, before the first server function touches data:
 * migrations, the jurisdiction registry, and — on a fresh database — the
 * demonstration organisation. Memoised on a promise so concurrent first
 * requests wait for the same run instead of racing each other into a
 * half-seeded database.
 */
import { getDb } from "./db/driver";
import { bootstrapJurisdictions } from "./compliance/monitor";
import { assertProductionConfig, env } from "./core/env";
import { logger } from "./core/logger";
import { seedDemoOrganization } from "./seed/demo";
import { prepareDocumentStore } from "./documents/storage";

let bootstrapPromise: Promise<void> | undefined;

/**
 * In production an unsafe configuration is fatal. Without APP_SECRET the
 * committed development fallback would derive the document encryption key and
 * sign sessions, so stored contracts would be decryptable and sessions
 * forgeable by anyone with the source. Every problem is logged, then one error
 * naming them all is thrown before the database is touched. Outside production
 * problems are only logged, so local development and tests are unaffected.
 */
export function enforceStartupConfig(problems: string[], isProduction: boolean): void {
  for (const problem of problems) logger.error("bootstrap.config_problem", { problem });
  if (isProduction && problems.length > 0) {
    throw new Error(`Refusing to start in production: ${problems.join("; ")}`);
  }
}

async function run(): Promise<void> {
  enforceStartupConfig(assertProductionConfig(), env.isProduction);

  // Opens the connection and applies migrations before anything else runs.
  await getDb().get("SELECT 1 AS ok");
  // Creates the private contract bucket on first start; refuses a public one.
  await prepareDocumentStore();
  await bootstrapJurisdictions();

  if (env.seedDemoData) {
    try {
      await seedDemoOrganization();
    } catch (error) {
      // A failed seed must not take the application down: a real organisation
      // signing up does not need the demo data to exist.
      logger.error("bootstrap.seed_failed", error);
    }
  }
}

export function ensureBootstrapped(): Promise<void> {
  if (!bootstrapPromise) {
    // A failed start (database unreachable, bad credentials) is retried on the
    // next request instead of leaving the process permanently broken.
    bootstrapPromise = run().catch((error: unknown) => {
      bootstrapPromise = undefined;
      throw error;
    });
  }
  return bootstrapPromise;
}
