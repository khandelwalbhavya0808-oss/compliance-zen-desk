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
import { readDemoAccess } from "@/server/auth/demo-access";
import { permissionsFor } from "@/shared/permissions";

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
    const session = await readSession();
    if (!session) return { authenticated: false as const };

    return {
      authenticated: true as const,
      user: session.user,
      permissions: permissionsFor(session.user.role),
      organization: await getOrganization(session.organizationId),
      unreadNotifications: await countUnread(session.organizationId, session.user.id),
    };
  }),
);

/**
 * Credentials for the demonstration organisation, so a first-time visitor can
 * get in without an invitation. Only ever available locally: see
 * `readDemoAccess` for the production-like refusal.
 */
export const getDemoAccess = query.handler(async () =>
  operation("auth.demo_access", () => readDemoAccess()),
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
    await signOut((await readSession())?.user);
    return { signedOut: true };
  }),
);
