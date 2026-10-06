/**
 * The wire contract between the server functions and the interface.
 *
 * Kept in shared code with no server imports so route components can type
 * against the same envelope the server produces, without pulling a database
 * module into the client bundle.
 */

export const ERROR_CODES = [
  "unauthenticated",
  "forbidden",
  "not_found",
  "validation_failed",
  "conflict",
  "rate_limited",
  "unsupported_media",
  "payload_too_large",
  "extraction_failed",
  "ai_unavailable",
  "ai_invalid_output",
  "workflow_state",
  "internal",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface FieldError {
  path: string;
  message: string;
}

export interface ApiError {
  code: ErrorCode;
  message: string;
  status: number;
  fields?: FieldError[];
  details?: Record<string, string | number | boolean>;
}

export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };
