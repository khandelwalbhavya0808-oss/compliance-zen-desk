import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Server-side tests. Each test file gets a fresh in-memory SQLite database
 * (DATABASE_URL=:memory:), no demo auto-seed, and no network: live source
 * connectors are exercised only through an injected fetch.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    pool: "forks",
    isolate: true,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      DATABASE_URL: ":memory:",
      SEED_DEMO_DATA: "false",
      NODE_ENV: "test",
      // A key exported in the developer's shell must never reach the suite:
      // the seed drafts through the AI service, so a live key would mean real,
      // billed API calls on every run. Tests that exercise the model path stub
      // both the key and fetch.
      ANTHROPIC_API_KEY: "",
    },
  },
});
