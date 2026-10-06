/**
 * Authentication endpoints.
 */
import { z } from "zod";

import { getRequestUrl } from "@tanstack/react-start/server";

import { mutation, query } from "./rpc";
import { operation } from "./guard";
import { readSession } from "@/server/auth/session";
import { consumeMagicLink, requestMagicLink, signIn, signOut, signUp } from "@/server/auth/service";
import { getOrganization } from "@/server/domain/organizations";
import { countUnread } from "@/server/domain/notifications";
import { demoOrganizationExists, DEMO_ORGANIZATION_SLUG, DEMO_PASSWORD } from "@/server/seed/demo";
import { getDb } from "@/server/db/driver";
import { permissionsFor } from "@/shared/permissions";
import { env } from "@/server/core/env";

const emailField = z.string().trim().min(3).max(200).email("Enter a valid email address");
const passwordField = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(200)
  // A letter plus one non-letter is a low bar deliberately: length does more for
  // password strength than composition rules, and the minimum above is 10.
  .refine((value) => /[a-zA-Z]/.test(value) && /[^a-zA-Z]/.test(value), {
    message: "Include at least one letter and one number or symbol",
  });

export const getSession = query.handler(async () =>
  operation("auth.session", async () => {
    const session = readSession();
    if (!session) return { authenticated: false as const };

    return {
      authenticated: true as const,
      user: session.user,
      permissions: permissionsFor(session.user.role),
      organization: getOrganization(session.organizationId),
      unreadNotifications: countUnread(session.organizationId, session.user.id),
    };
  }),
);

/**
 * Credentials for the demonstration organisation, so a first-time visitor can
 * get in without an invitation. Only ever returned outside production, and only
 * while the demo organisation exists.
 */
export const getDemoAccess = query.handler(async () =>
  operation("auth.demo_access", async () => {
    if (env.isProduction || !env.seedDemoData || !demoOrganizationExists()) {
      return { available: false as const };
    }

    const users = getDb().all<{ name: string; email: string; role: string }>(
      `SELECT u.name, u.email, u.role
       FROM users u JOIN organizations o ON o.id = u.organization_id
       WHERE o.slug = ? AND u.is_demo = 1
       ORDER BY CASE u.role WHEN 'owner' THEN 0 WHEN 'legal' THEN 1 WHEN 'hr' THEN 2 ELSE 3 END`,
      [DEMO_ORGANIZATION_SLUG],
    );

    return { available: true as const, password: DEMO_PASSWORD, accounts: users };
  }),
);

export const signUpFn = mutation
  .validator(
    z.object({
      organizationName: z.string().trim().min(2, "Enter your organisation's name").max(120),
      name: z.string().trim().min(2, "Enter your name").max(120),
      email: emailField,
      password: passwordField,
      headquarters: z.string().trim().max(120).optional(),
    }),
  )
  .handler(async ({ data }) =>
    operation("auth.sign_up", async () => {
      const user = await signUp({
        organizationName: data.organizationName,
        name: data.name,
        email: data.email,
        password: data.password,
        ...(data.headquarters ? { headquarters: data.headquarters } : {}),
      });
      return { user };
    }),
  );

export const signInFn = mutation
  .validator(
    z.object({ email: emailField, password: z.string().min(1, "Enter your password").max(200) }),
  )
  .handler(async ({ data }) =>
    operation("auth.sign_in", async () => ({ user: await signIn(data.email, data.password) })),
  );

export const requestMagicLinkFn = mutation
  .validator(z.object({ email: emailField }))
  .handler(async ({ data }) =>
    operation("auth.magic_link", async () => {
      const url = getRequestUrl();
      return requestMagicLink(data.email, url.origin);
    }),
  );

export const consumeMagicLinkFn = mutation
  .validator(z.object({ token: z.string().min(10).max(400) }))
  .handler(async ({ data }) =>
    operation("auth.magic_link_consume", async () => ({ user: consumeMagicLink(data.token) })),
  );

export const signOutFn = mutation.handler(async () =>
  operation("auth.sign_out", async () => {
    signOut(readSession()?.user);
    return { signedOut: true };
  }),
);
