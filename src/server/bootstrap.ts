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

let bootstrapPromise: Promise<void> | undefined;

async function run(): Promise<void> {
  const problems = assertProductionConfig();
  for (const problem of problems) logger.error("bootstrap.config_problem", { problem });

  getDb(); // Opens the connection and applies migrations.
  bootstrapJurisdictions();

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
  if (!bootstrapPromise) bootstrapPromise = run();
  return bootstrapPromise;
}
