/**
 * Demo sign-in details shown on /sign-in.
 *
 * The demo accounts share a password committed to this repository, so they
 * are only ever revealed locally. A production-like deployment
 * (NODE_ENV=production, a Postgres database or Supabase configured) never
 * returns them, even if demo seeding was explicitly opted into, because no
 * single environment variable should be able to expose them.
 */
import { getDb } from "../db/driver";
import { env } from "../core/env";
import { demoOrganizationExists, DEMO_ORGANIZATION_SLUG, DEMO_PASSWORD } from "../seed/demo";

export type DemoAccess =
  | { available: false }
  | {
      available: true;
      password: string;
      accounts: Array<{ name: string; email: string; role: string }>;
    };

export async function readDemoAccess(): Promise<DemoAccess> {
  if (env.isProductionLike || !env.seedDemoData || !(await demoOrganizationExists())) {
    return { available: false };
  }

  const accounts = await getDb().all<{ name: string; email: string; role: string }>(
    `SELECT u.name, u.email, u.role
     FROM users u JOIN organizations o ON o.id = u.organization_id
     WHERE o.slug = ? AND u.is_demo = 1
     ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'legal' THEN 1 WHEN 'hr' THEN 2 ELSE 3 END`,
    [DEMO_ORGANIZATION_SLUG],
  );

  return { available: true, password: DEMO_PASSWORD, accounts };
}
