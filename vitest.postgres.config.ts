import { defineConfig, mergeConfig } from "vitest/config";

import base from "./vitest.config";

/**
 * The same suite against Postgres. Defaults to PGlite (Postgres compiled to
 * WebAssembly, in-process, nothing to install). Set TEST_DATABASE_URL to a
 * real server — a Supabase branch or a local container — to run there instead.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      env: {
        DATABASE_URL: process.env["TEST_DATABASE_URL"] ?? "pglite://memory",
      },
    },
  }),
);
