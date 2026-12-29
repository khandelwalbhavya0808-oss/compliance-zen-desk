/**
 * Application bootstrap.
 *
 * Runs once per process, before the first server function touches data:
 * migrations, the jurisdiction registry and its verified provisions, and — on
 * a fresh database — the demonstration organisation. Memoised on a promise so concurrent first
 * requests wait for the same run instead of racing each other into a
 * half-seeded database.
 */
import { getDb } from "./db/driver";
import { bootstrapJurisdictions, recordAllVerifiedProvisions } from "./compliance/monitor";
import { assertProductionConfig, env } from "./core/env";
import { enforceStartupConfig } from "./core/startup-config";
import { logger } from "./core/logger";
import { seedDemoOrganization } from "./seed/demo";
import { prepareDocumentStore } from "./documents/storage";

// Re-exported: callers and tests have always imported it from here.
export { enforceStartupConfig };

let bootstrapPromise: Promise<void> | undefined;

async function run(): Promise<void> {
  enforceStartupConfig(assertProductionConfig(), env.isProduction);

  // Opens the connection and applies migrations before anything else runs.
  await getDb().get("SELECT 1 AS ok");
  // Creates the private contract bucket on first start; refuses a public one.
  await prepareDocumentStore();
  await bootstrapJurisdictions();
  // The verified provisions in force, curated from the official text, so a
  // contract uploaded before the first monitoring pass is still assessed.
  // Recorded through the monitor's own path; no source is contacted.
  const recorded = await recordAllVerifiedProvisions();
  if (recorded > 0) logger.info("bootstrap.provisions_recorded", { recorded });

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
