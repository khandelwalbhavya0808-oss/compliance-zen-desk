/**
 * Application-level error taxonomy.
 *
 * Every layer below the API surface throws `AppError`. The API layer converts it
 * into the transport envelope in `result.ts`, so callers always see the same
 * shape regardless of where the failure came from. The codes themselves live in
 * shared code because the interface branches on them.
 */
import type { ErrorCode, FieldError } from "@/shared/api";

export type { ErrorCode, FieldError };

const STATUS: Record<ErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  validation_failed: 422,
  conflict: 409,
  rate_limited: 429,
  unsupported_media: 415,
  payload_too_large: 413,
  extraction_failed: 422,
  ai_unavailable: 503,
  ai_invalid_output: 502,
  workflow_state: 409,
  internal: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: FieldError[] | undefined;
  /** Extra context that is safe to show a user. Never put contract text here. */
  readonly details: Record<string, string | number | boolean> | undefined;

  constructor(
    code: ErrorCode,
    message: string,
    options?: {
      fields?: FieldError[];
      details?: Record<string, string | number | boolean>;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.status = STATUS[code];
    this.fields = options?.fields;
    this.details = options?.details;
  }
}

export const unauthenticated = (m = "You need to sign in to continue.") =>
  new AppError("unauthenticated", m);
export const forbidden = (m = "You do not have permission to do that.") =>
  new AppError("forbidden", m);
export const notFound = (what = "Record") => new AppError("not_found", `${what} not found.`);
export const conflict = (m: string) => new AppError("conflict", m);
export const workflowState = (m: string) => new AppError("workflow_state", m);

export function isAppError(e: unknown): e is AppError {
  return (
    e instanceof AppError ||
    (typeof e === "object" && e !== null && (e as { name?: string }).name === "AppError")
  );
}
