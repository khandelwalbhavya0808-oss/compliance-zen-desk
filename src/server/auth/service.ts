/**
 * Authentication flows.
 *
 * Two ways in, both landing on the same session record: a password, or a
 * single-use magic link. Sign-in responses are deliberately uniform — an
 * unknown address and a wrong password produce the same message and the same
 * work, so the endpoint cannot be used to enumerate who works at a customer.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { getDb } from "../db/driver";
import { newId } from "../core/ids";
import { env } from "../core/env";
import { AppError } from "../core/errors";
import { logger } from "../core/logger";
import { enforceRateLimit, RATE_LIMITS } from "../core/rate-limit";
import { getEmailTransport } from "../notifications/channels";
import { defaultPreferences } from "../notifications/dispatcher";
import { recordAudit } from "../domain/audit";
import { hashPassword, verifyPassword } from "./password";
import { createSession, currentIpHash, revokeCurrentSession, type SessionUser } from "./session";
import { ROLE_LABELS, type Role } from "@/shared/types";

const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return base || "organisation";
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  let candidate = base;
  let counter = 2;
  while (
    await getDb().get<{ id: string }>("SELECT id FROM organizations WHERE slug = ?", [candidate])
  ) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

interface UserRow {
  id: string;
  organization_id: string;
  name: string;
  email: string;
  role: string;
  password_hash: string | null;
  status: string;
}

async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  return await getDb().get<UserRow>(
    "SELECT id, organization_id, name, email, role, password_hash, status FROM users WHERE email = ?",
    [email],
  );
}

function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    email: row.email,
    role: row.role as Role,
  };
}

export interface SignUpInput {
  organizationName: string;
  name: string;
  email: string;
  password: string;
  headquarters?: string;
}

export async function signUp(input: SignUpInput): Promise<SessionUser> {
  const email = normalizeEmail(input.email);
  enforceRateLimit(RATE_LIMITS.signUp, currentIpHash() ?? "anonymous");

  if (await findUserByEmail(email)) {
    throw new AppError("conflict", "An account already exists for that email address.", {
      fields: [{ path: "email", message: "Already registered" }],
    });
  }

  const db = getDb();
  const organizationId = newId("org");
  const userId = newId("usr");
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(input.password);

  await db.transaction(async () => {
    await db.run(
      `INSERT INTO organizations (id, name, slug, headquarters, plan, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'trial', 0, ?, ?)`,
      [
        organizationId,
        input.organizationName,
        await uniqueSlug(input.organizationName),
        input.headquarters ?? null,
        now,
        now,
      ],
    );
    await db.run(
      `INSERT INTO users (id, organization_id, name, email, role, password_hash, status, last_active_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'owner', ?, 'active', ?, ?, ?)`,
      [userId, organizationId, input.name, email, passwordHash, now, now, now],
    );
  });

  await defaultPreferences(organizationId, userId);
  await createSession(userId, organizationId);

  await recordAudit({
    organizationId,
    userId,
    actorLabel: input.name,
    actorRole: ROLE_LABELS.owner,
    action: "Created organisation",
    entityType: "organization",
    entityId: organizationId,
    summary: input.organizationName,
    ipHash: currentIpHash(),
  });

  return {
    id: userId,
    organizationId,
    name: input.name,
    email,
    role: "owner",
  };
}

export async function signIn(emailInput: string, password: string): Promise<SessionUser> {
  const email = normalizeEmail(emailInput);
  enforceRateLimit(RATE_LIMITS.signIn, `${currentIpHash() ?? "anonymous"}:${email}`);

  const user = await findUserByEmail(email);
  // Always do the hashing work, so a missing account and a wrong password take
  // the same time and return the same message.
  const valid = await verifyPassword(password, user?.password_hash ?? null);

  if (!user || !valid || user.status === "suspended") {
    throw new AppError("unauthenticated", "That email address and password do not match.");
  }

  const now = new Date().toISOString();
  await getDb().run(
    "UPDATE users SET status = 'active', last_active_at = ?, updated_at = ? WHERE id = ?",
    [now, now, user.id],
  );
  await createSession(user.id, user.organization_id);

  await recordAudit({
    organizationId: user.organization_id,
    userId: user.id,
    actorLabel: user.name,
    actorRole: ROLE_LABELS[user.role as Role],
    action: "Signed in",
    entityType: "session",
    entityId: user.id,
    summary: "Password sign-in",
    ipHash: currentIpHash(),
  });

  return toSessionUser(user);
}

export interface MagicLinkResult {
  /** Present only outside production, so the demo can complete the flow. */
  devLink?: string;
  emailQueued: boolean;
}

export async function requestMagicLink(
  emailInput: string,
  origin: string,
): Promise<MagicLinkResult> {
  const email = normalizeEmail(emailInput);
  enforceRateLimit(RATE_LIMITS.magicLink, `${currentIpHash() ?? "anonymous"}:${email}`);

  const user = await findUserByEmail(email);
  if (!user) {
    // Silent success: the caller cannot tell whether the address exists.
    logger.info("auth.magic_link_unknown_address");
    return { emailQueued: true };
  }

  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await getDb().run(
    `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at, created_at)
     VALUES (?, ?, 'magic_link', ?, ?, ?)`,
    [
      newId("mlk"),
      user.id,
      createHash("sha256").update(token).digest("hex"),
      new Date(now.getTime() + MAGIC_LINK_TTL_MS).toISOString(),
      now.toISOString(),
    ],
  );

  const link = `${origin}/sign-in/link?token=${token}`;
  const transport = getEmailTransport();
  let emailQueued = true;
  try {
    await transport.send({
      to: email,
      subject: "Your Kindred sign-in link",
      text: `Sign in to Kindred: ${link}\n\nThis link works once and expires in 15 minutes.`,
    });
  } catch (error) {
    emailQueued = false;
    logger.warn("auth.magic_link_send_failed", { transport: transport.name });
    void error;
  }

  return env.isProduction ? { emailQueued } : { emailQueued, devLink: link };
}

export async function consumeMagicLink(token: string): Promise<SessionUser> {
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const row = await getDb().get<{
    id: string;
    user_id: string;
    expires_at: string;
    consumed_at: string | null;
    token_hash: string;
  }>(
    "SELECT id, user_id, expires_at, consumed_at, token_hash FROM auth_tokens WHERE purpose = 'magic_link' AND token_hash = ?",
    [tokenHash],
  );

  const invalid = new AppError(
    "unauthenticated",
    "That sign-in link is no longer valid. Request a new one.",
  );
  if (!row) throw invalid;

  const supplied = Buffer.from(tokenHash);
  const stored = Buffer.from(row.token_hash);
  if (supplied.length !== stored.length || !timingSafeEqual(supplied, stored)) throw invalid;
  if (row.consumed_at) throw invalid;
  if (new Date(row.expires_at).getTime() <= Date.now()) throw invalid;

  const user = await getDb().get<UserRow>(
    "SELECT id, organization_id, name, email, role, password_hash, status FROM users WHERE id = ?",
    [row.user_id],
  );
  if (!user || user.status === "suspended") throw invalid;

  const now = new Date().toISOString();
  await getDb().run("UPDATE auth_tokens SET consumed_at = ? WHERE id = ?", [now, row.id]);
  await getDb().run(
    "UPDATE users SET status = 'active', last_active_at = ?, updated_at = ? WHERE id = ?",
    [now, now, user.id],
  );
  await createSession(user.id, user.organization_id);

  await recordAudit({
    organizationId: user.organization_id,
    userId: user.id,
    actorLabel: user.name,
    actorRole: ROLE_LABELS[user.role as Role],
    action: "Signed in",
    entityType: "session",
    entityId: user.id,
    summary: "Magic-link sign-in",
    ipHash: currentIpHash(),
  });

  return toSessionUser(user);
}

export async function signOut(user: SessionUser | undefined): Promise<void> {
  if (user) {
    await recordAudit({
      organizationId: user.organizationId,
      userId: user.id,
      actorLabel: user.name,
      actorRole: ROLE_LABELS[user.role],
      action: "Signed out",
      entityType: "session",
      entityId: user.id,
      summary: "Session ended",
      ipHash: currentIpHash(),
    });
  }
  await revokeCurrentSession();
}

export async function setPassword(userId: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  await getDb().run(
    "UPDATE users SET password_hash = ?, status = 'active', updated_at = ? WHERE id = ?",
    [hash, new Date().toISOString(), userId],
  );
}
