/**
 * Session management.
 *
 * Sessions are rows, not self-contained cookies: the browser holds an opaque
 * random token, the database holds its SHA-256 and the expiry. That makes
 * sessions revocable — a requirement when a leaver still has a laptop with a
 * cookie for an organisation's employment contracts.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestIP,
  setCookie,
} from "@tanstack/react-start/server";

import { getDb } from "../db/driver";
import { env } from "../core/env";
import { newId } from "../core/ids";
import { unauthenticated } from "../core/errors";
import type { Role } from "@/shared/types";

export const SESSION_COOKIE = "kindred_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const SLIDING_REFRESH_MS = 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
}

export interface AuthContext {
  user: SessionUser;
  sessionId: string;
  organizationId: string;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  return createHash("sha256").update(`${ip}:${env.appSecret}`).digest("hex").slice(0, 32);
}

/**
 * Request-scoped helpers throw when there is no request — bootstrap and seeding
 * run outside one. Those paths want "unknown", not a crash.
 */
function outsideRequest<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

export async function createSession(userId: string, organizationId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await getDb().run(
    `INSERT INTO sessions (id, user_id, organization_id, token_hash, created_at, expires_at, last_seen_at, user_agent, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId("ses"),
      userId,
      organizationId,
      hashToken(token),
      now.toISOString(),
      expiresAt.toISOString(),
      now.toISOString(),
      outsideRequest(() => getRequestHeader("user-agent"))?.slice(0, 200) ?? null,
      currentIpHash(),
    ],
  );

  setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.isProduction,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });

  return token;
}

interface SessionRow {
  session_id: string;
  expires_at: string;
  last_seen_at: string;
  user_id: string;
  organization_id: string;
  name: string;
  email: string;
  role: string;
  status: string;
}

/** Returns the signed-in user, or undefined when there is no valid session. */
export async function readSession(): Promise<AuthContext | undefined> {
  const token = outsideRequest(() => getCookie(SESSION_COOKIE));
  if (!token) return undefined;

  const row = await getDb().get<SessionRow>(
    `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, s.organization_id,
            u.id AS user_id, u.name, u.email, u.role, u.status
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL`,
    [hashToken(token)],
  );

  if (!row) return undefined;
  if (new Date(row.expires_at).getTime() <= Date.now()) return undefined;
  if (row.status !== "active") return undefined;

  // Sliding refresh, at most once an hour, so an active reviewer is not signed
  // out mid-approval but the row still expires for an idle browser.
  if (Date.now() - new Date(row.last_seen_at).getTime() > SLIDING_REFRESH_MS) {
    const now = new Date();
    await getDb().run("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?", [
      now.toISOString(),
      new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      row.session_id,
    ]);
    await getDb().run("UPDATE users SET last_active_at = ? WHERE id = ?", [
      now.toISOString(),
      row.user_id,
    ]);
  }

  return {
    sessionId: row.session_id,
    organizationId: row.organization_id,
    user: {
      id: row.user_id,
      organizationId: row.organization_id,
      name: row.name,
      email: row.email,
      role: row.role as Role,
    },
  };
}

export async function requireSession(): Promise<AuthContext> {
  const context = await readSession();
  if (!context) throw unauthenticated();
  return context;
}

export async function revokeCurrentSession(): Promise<void> {
  const token = getCookie(SESSION_COOKIE);
  if (token) {
    await getDb().run("UPDATE sessions SET revoked_at = ? WHERE token_hash = ?", [
      new Date().toISOString(),
      hashToken(token),
    ]);
  }
  deleteCookie(SESSION_COOKIE, { path: "/" });
}

export async function revokeAllSessionsForUser(userId: string): Promise<void> {
  await getDb().run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [
    new Date().toISOString(),
    userId,
  ]);
}

export function currentIpHash(): string | null {
  return hashIp(outsideRequest(() => getRequestIP({ xForwardedFor: true })));
}
