/**
 * Production must not start with an unsafe configuration: without APP_SECRET
 * the committed development fallback would encrypt contracts and sign
 * sessions. Outside production the same problems are only logged.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { enforceStartupConfig } from "@/server/bootstrap";
import { checkConfigAtProcessStart } from "@/server/core/startup-config";

describe("enforceStartupConfig", () => {
  it("throws in production, naming every problem", () => {
    expect(() =>
      enforceStartupConfig(["APP_SECRET is not set", "Supabase Storage is not configured"], true),
    ).toThrow(
      "Refusing to start in production: APP_SECRET is not set; Supabase Storage is not configured",
    );
  });

  it("only logs outside production", () => {
    expect(() => enforceStartupConfig(["APP_SECRET is not set"], false)).not.toThrow();
  });

  it("lets a clean production config through", () => {
    expect(() => enforceStartupConfig([], true)).not.toThrow();
  });
});

describe("production bootstrap", () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
    vi.resetModules();
  });

  it("refuses to bootstrap with a missing APP_SECRET, before touching the database", async () => {
    process.env["NODE_ENV"] = "production";
    delete process.env["APP_SECRET"];
    // Every other production check is satisfied, so APP_SECRET is the only
    // problem. The database address is unreachable on purpose: if the config
    // check did not run first, this would fail with a connection error instead.
    process.env["DATABASE_URL"] = "postgres://user:pw@127.0.0.1:1/unreachable";
    process.env["SUPABASE_URL"] = "https://project.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "service-role-key";
    vi.resetModules();

    const { ensureBootstrapped } = await import("@/server/bootstrap");
    await expect(ensureBootstrapped()).rejects.toThrow(
      "Refusing to start in production: APP_SECRET is not set",
    );
    // Still refused on the next request: nothing is ever served unsafely.
    await expect(ensureBootstrapped()).rejects.toThrow(/APP_SECRET is not set/);
  });
});

describe("checkConfigAtProcessStart", () => {
  const saved = { ...process.env };

  afterEach(() => {
    process.env = { ...saved };
    vi.resetModules();
  });

  it("does nothing outside production, whatever the config", () => {
    const exit = vi.fn();
    checkConfigAtProcessStart(exit, false);
    expect(exit).not.toHaveBeenCalled();
  });

  it("exits the process in production when the config is unsafe", async () => {
    process.env["NODE_ENV"] = "production";
    delete process.env["APP_SECRET"];
    process.env["DATABASE_URL"] = "postgres://user:pw@127.0.0.1:1/unreachable";
    process.env["SUPABASE_URL"] = "https://project.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "service-role-key";
    vi.resetModules();

    const { checkConfigAtProcessStart: check } = await import("@/server/core/startup-config");
    const exit = vi.fn();
    check(exit);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("lets a complete production config start", async () => {
    process.env["NODE_ENV"] = "production";
    process.env["APP_SECRET"] = "a-real-secret-that-is-not-the-development-fallback";
    process.env["DATABASE_URL"] = "postgres://user:pw@127.0.0.1:1/unreachable";
    process.env["SUPABASE_URL"] = "https://project.supabase.co";
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "service-role-key";
    vi.resetModules();

    const { checkConfigAtProcessStart: check } = await import("@/server/core/startup-config");
    const exit = vi.fn();
    check(exit);
    expect(exit).not.toHaveBeenCalled();
  });
});
