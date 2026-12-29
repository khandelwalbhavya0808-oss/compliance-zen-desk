// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Passed through to nitro as-is. Declared apart because the wrapper's type
// lists only preset/output/cloudflare, though it forwards every nitro option.
const nitro = {
  preset: "node-server",
  // Runs at process start, before listening: a production deployment with a
  // missing secret, database or storage setting exits instead of serving.
  plugins: ["./src/server/nitro/startup-config.ts"],
};

export default defineConfig({
  // Build a Node server instead of the wrapper's default Cloudflare Workers bundle. The app
  // needs Node's scrypt (password hashing) and TCP sockets (the `pg` Postgres driver), which
  // Workers does not provide. This only overrides the preset of the nitro plugin the wrapper
  // already registers; it does not add a second one. Output: .output/server/index.mjs.
  nitro,
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
