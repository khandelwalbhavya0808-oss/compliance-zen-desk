/**
 * The production configuration check.
 *
 * Kept apart from the bootstrap (migrations, the bucket, seeding) so the server
 * entry can run it the moment the process starts without loading the database
 * layer. See `checkConfigAtProcessStart`.
 */
import { assertProductionConfig, env } from "./env";
import { logger } from "./logger";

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

/**
 * Run once when the server process starts. In production a misconfigured
 * deployment exits here instead of logging "Listening on", passing the host's
 * health check and then failing every request. Outside production it does
 * nothing: the lazy bootstrap still logs the same problems on first use.
 */
export function checkConfigAtProcessStart(
  exit: (code: number) => void = (code) => process.exit(code),
  isProduction: boolean = env.isProduction,
): void {
  if (!isProduction) return;
  try {
    enforceStartupConfig(assertProductionConfig(), true);
  } catch (error) {
    logger.error("bootstrap.refused_to_start", {
      reason: error instanceof Error ? error.message : "Invalid production configuration",
    });
    exit(1);
  }
}
