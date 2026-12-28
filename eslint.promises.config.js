// Type-aware promise checks for server code and tests. Run with:
//   npx eslint -c eslint.promises.config.js src/server src/api tests
// Catches async calls whose result is dropped (no-floating-promises) and
// promises used where a value is expected, such as `if (promise)`
// (no-misused-promises) — mistakes the compiler alone does not report.
import tseslint from "typescript-eslint";

export default tseslint.config({
  files: ["src/server/**/*.ts", "src/api/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts"],
  extends: [tseslint.configs.base],
  languageOptions: {
    parserOptions: {
      project: ["./tsconfig.test.json"],
      tsconfigRootDir: import.meta.dirname,
    },
  },
  rules: {
    "@typescript-eslint/no-floating-promises": "error",
    "@typescript-eslint/no-misused-promises": "error",
    "@typescript-eslint/await-thenable": "error",
  },
});
