/**
 * Safety defaults must fail closed whenever a deployment looks like
 * production, even if NODE_ENV is unset: a Postgres DATABASE_URL or a
 * SUPABASE_URL is enough. Local zero-config development keeps the demo.
 *
 * Each case sets the environment, then loads fresh modules, because
 * configuration is read when env.ts is imported.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const saved = { ...process.env };

/** Applies `vars` on top of a clean test environment with NODE_ENV unset. */
function configure(vars: Record<string, string | undefined>): void {
  process.env = { ...saved };
  delete process.env["NODE_ENV"];
  delete process.env["APP_SECRET"];
  delete process.env["SUPABASE_URL"];
  delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
  delete process.env["SEED_DEMO_DATA"];
  process.env["DATABASE_URL"] = ":memory:";
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.resetModules();
}

async function loadEnv() {
  return (await import("@/server/core/env")).env;
}

afterEach(() => {
  process.env = { ...saved };
  vi.resetModules();
});

describe("production-like detection", () => {
  it("is off for plain local development", async () => {
    configure({});
    expect((await loadEnv()).isProductionLike).toBe(false);
  });

  it.each([
    ["NODE_ENV=production", { NODE_ENV: "production" }],
    ["a Postgres DATABASE_URL", { DATABASE_URL: "postgres://user:pw@db.example.com:5432/app" }],
    ["a postgresql:// DATABASE_URL", { DATABASE_URL: "postgresql://user:pw@db.example.com/app" }],
    ["SUPABASE_URL", { SUPABASE_URL: "https://project.supabase.co" }],
  ])("is on with %s alone", async (_label, vars) => {
    configure(vars);
    expect((await loadEnv()).isProductionLike).toBe(true);
  });

  it("is off for the in-process Postgres used by tests", async () => {
    configure({ DATABASE_URL: "pglite://memory" });
    expect((await loadEnv()).isProductionLike).toBe(false);
  });
});

describe("1. the development APP_SECRET fallback", () => {
  it("is refused with NODE_ENV unset and a Postgres DATABASE_URL", async () => {
    configure({ DATABASE_URL: "postgres://user:pw@db.example.com:5432/app" });
    const env = await loadEnv();
    expect(() => env.appSecret).toThrow(/APP_SECRET must be set/);
    // Contract encryption, which derives its key from the secret, fails closed too.
    const { encrypt } = await import("@/server/documents/storage");
    expect(() => encrypt(new Uint8Array([1, 2, 3]))).toThrow(/APP_SECRET must be set/);
  });

  it("is refused with NODE_ENV unset and only SUPABASE_URL set", async () => {
    configure({ SUPABASE_URL: "https://project.supabase.co" });
    const env = await loadEnv();
    expect(() => env.appSecret).toThrow(/APP_SECRET must be set/);
  });

  it("is refused even when APP_SECRET is set to the development value", async () => {
    configure({
      SUPABASE_URL: "https://project.supabase.co",
      APP_SECRET: "kindred-development-secret-do-not-use-in-production",
    });
    const env = await loadEnv();
    expect(() => env.appSecret).toThrow(/APP_SECRET must be set/);
  });

  it("uses a real APP_SECRET when one is provided", async () => {
    configure({ SUPABASE_URL: "https://project.supabase.co", APP_SECRET: "a-real-secret-value" });
    expect((await loadEnv()).appSecret).toBe("a-real-secret-value");
  });

  it("still falls back locally so the demo works with no configuration", async () => {
    configure({});
    expect((await loadEnv()).appSecret).toBe("kindred-development-secret-do-not-use-in-production");
  });
});

describe("2. demo credentials on /sign-in (getDemoAccess)", () => {
  it("are refused in a production-like deployment, even with demo seeding opted into", async () => {
    // SUPABASE_URL is the only production signal; NODE_ENV is unset. Seeding is
    // explicitly opted into so the demo organisation really exists.
    configure({ SUPABASE_URL: "https://project.supabase.co", SEED_DEMO_DATA: "true" });
    const { seedDemoOrganization, demoOrganizationExists } = await import("@/server/seed/demo");
    await seedDemoOrganization();
    expect(await demoOrganizationExists()).toBe(true);

    const { readDemoAccess } = await import("@/server/auth/demo-access");
    const access = await readDemoAccess();
    expect(access).toEqual({ available: false });
    expect(JSON.stringify(access)).not.toContain("KindredDemo1!");
  });

  it("are shown locally once the demo organisation is seeded", async () => {
    configure({});
    const { seedDemoOrganization, DEMO_PASSWORD } = await import("@/server/seed/demo");
    await seedDemoOrganization();
    const { readDemoAccess } = await import("@/server/auth/demo-access");
    const access = await readDemoAccess();
    expect(access.available).toBe(true);
    if (access.available) {
      expect(access.password).toBe(DEMO_PASSWORD);
      expect(access.accounts.map((account) => account.email)).toContain("priya@northbeam.example");
    }
  });
});

describe("3. demo data seeding", () => {
  it("is off in a production-like deployment unless explicitly opted into", async () => {
    configure({ SUPABASE_URL: "https://project.supabase.co" });
    expect((await loadEnv()).seedDemoData).toBe(false);

    // The real bootstrap path: NODE_ENV is unset, so config problems are only
    // logged, and the bootstrap must still not seed the demo organisation.
    const { ensureBootstrapped } = await import("@/server/bootstrap");
    await ensureBootstrapped();
    const { demoOrganizationExists } = await import("@/server/seed/demo");
    expect(await demoOrganizationExists()).toBe(false);
  });

  it("does not treat anything but an explicit 'true' as opting in", async () => {
    for (const value of ["1", "yes", "TRUE", undefined]) {
      configure({ DATABASE_URL: "postgres://user:pw@db.example.com/app", SEED_DEMO_DATA: value });
      expect((await loadEnv()).seedDemoData, String(value)).toBe(false);
    }
  });

  it("runs with an explicit SEED_DEMO_DATA=true", async () => {
    configure({ SUPABASE_URL: "https://project.supabase.co", SEED_DEMO_DATA: "true" });
    expect((await loadEnv()).seedDemoData).toBe(true);
  });

  it("stays on by default for local development, and can be turned off", async () => {
    configure({});
    expect((await loadEnv()).seedDemoData).toBe(true);
    configure({ SEED_DEMO_DATA: "false" });
    expect((await loadEnv()).seedDemoData).toBe(false);
  });
});
