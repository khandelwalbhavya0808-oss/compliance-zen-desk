/**
 * Server-side handler wrappers.
 *
 * These are called only from inside `.handler()` bodies, which the compiler
 * removes from the browser build — that is what keeps the database, auth and
 * domain modules out of the client bundle.
 *
 * Every handler goes through one of them, so the response envelope, the
 * bootstrap, the permission check and the tenant scope are applied uniformly
 * rather than per endpoint.
 */
import { ensureBootstrapped } from "@/server/bootstrap";
import { enforceRateLimit, RATE_LIMITS } from "@/server/core/rate-limit";
import { requireAuth, type RequestContext } from "@/server/auth/context";
import { handle, type ApiResponse } from "@/server/core/result";
import type { Permission } from "@/shared/permissions";

/** An unauthenticated operation: bootstrap, run, wrap the result. */
export function operation<T>(name: string, fn: () => Promise<T> | T): Promise<ApiResponse<T>> {
  return handle(name, async () => {
    await ensureBootstrapped();
    return fn();
  });
}

/**
 * An authorised read. Resolves the session, checks the permission the operation
 * declares, then hands the domain layer a context whose organisation id came
 * from the session — never from the request body.
 */
export function authorized<T>(
  name: string,
  permission: Permission,
  fn: (context: RequestContext) => Promise<T> | T,
): Promise<ApiResponse<T>> {
  return operation(name, async () => fn(await requireAuth(permission)));
}

/** An authorised write. Adds a per-user write budget on top of the permission check. */
export function authorizedMutation<T>(
  name: string,
  permission: Permission,
  fn: (context: RequestContext) => Promise<T> | T,
): Promise<ApiResponse<T>> {
  return operation(name, async () => {
    const context = await requireAuth(permission);
    enforceRateLimit(RATE_LIMITS.mutation, context.user.id);
    return fn(context);
  });
}

export type { ApiResponse, RequestContext };
