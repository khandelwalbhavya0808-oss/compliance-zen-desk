/**
 * Redaction-aware logger.
 *
 * This platform stores employment contracts and employee records. Contract
 * bodies, extracted text, clause wording and personal data must never reach the
 * log stream, so anything passed through here is scrubbed of known-sensitive
 * keys and long free-text values before it is written.
 */

const SENSITIVE_KEYS = new Set([
  "extractedtext",
  "extracted_text",
  "text",
  "body",
  "clause",
  "affected_clause",
  "affectedclause",
  "originaltext",
  "original_text",
  "suggestedtext",
  "suggested_text",
  "proposedclause",
  "proposed_clause",
  "content",
  "password",
  "passwordhash",
  "password_hash",
  "token",
  "tokenhash",
  "token_hash",
  "email",
  "name",
  "prompt",
  "completion",
  "data",
]);

const MAX_VALUE_LENGTH = 120;

function scrubValue(key: string, value: unknown, depth: number): unknown {
  if (SENSITIVE_KEYS.has(key.toLowerCase())) return "[redacted]";
  return scrub(value, depth + 1);
}

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > MAX_VALUE_LENGTH
      ? `${value.slice(0, MAX_VALUE_LENGTH)}…[truncated]`
      : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.slice(0, 10).map((v) => scrub(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = scrubValue(k, v, depth);
    return out;
  }
  return "[unloggable]";
}

function emit(level: "info" | "warn" | "error", scope: string, payload?: unknown) {
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${scope}`;
  if (payload === undefined) {
    console[level](line);
    return;
  }
  if (level === "error" && payload instanceof Error) {
    console.error(line, payload.message, payload.stack?.split("\n").slice(0, 4).join("\n"));
    return;
  }
  console[level](line, scrub(payload));
}

export const logger = {
  info: (scope: string, payload?: unknown) => emit("info", scope, payload),
  warn: (scope: string, payload?: unknown) => emit("warn", scope, payload),
  error: (scope: string, payload?: unknown) => emit("error", scope, payload),
};
