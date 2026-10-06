/**
 * The single response envelope every server function returns.
 *
 * Server functions never throw across the RPC boundary for expected failures —
 * they resolve with `{ ok: false, error }` so the client can render precise
 * states (permission denied, validation, workflow conflict) instead of a
 * generic error boundary. Unexpected failures are logged server-side and
 * flattened to an opaque `internal` error, so an internal message never leaks
 * into a browser.
 */
import { z } from "zod";

import { AppError, isAppError } from "./errors";
import { logger } from "./logger";
import type { ApiError, ApiResponse, FieldError } from "@/shared/api";

export type { ApiError, ApiResponse };

export function ok<T>(data: T): ApiResponse<T> {
  return { ok: true, data };
}

export function fail(error: AppError): ApiResponse<never> {
  const payload: ApiError = { code: error.code, message: error.message, status: error.status };
  if (error.fields) payload.fields = error.fields;
  if (error.details) payload.details = error.details;
  return { ok: false, error: payload };
}

function fromZod(error: z.ZodError): AppError {
  const fields: FieldError[] = error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
  return new AppError("validation_failed", "Some fields need attention.", { fields });
}

/**
 * Wraps a server-function handler body. Keeps error translation, logging and
 * redaction in exactly one place.
 */
export async function handle<T>(operation: string, fn: () => Promise<T>): Promise<ApiResponse<T>> {
  try {
    return ok(await fn());
  } catch (error) {
    if (error instanceof z.ZodError) return fail(fromZod(error));
    if (isAppError(error)) {
      if (error.status >= 500) logger.error(operation, error);
      else logger.warn(operation, { code: error.code, message: error.message });
      return fail(error as AppError);
    }
    logger.error(operation, error);
    return fail(
      new AppError("internal", "Something went wrong on our side. The team has been notified."),
    );
  }
}
