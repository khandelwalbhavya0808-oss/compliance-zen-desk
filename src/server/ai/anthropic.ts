/**
 * Anthropic provider.
 *
 * A single Messages API call with the structured prompt and a hard timeout. The
 * system prompt asks for one JSON object; the response goes through the same
 * validation gate as every other provider before it can be stored.
 *
 * Current models reject both an assistant prefill and `temperature` with a 400,
 * so neither is sent. A failed call is logged here with its HTTP status and the
 * API's error type (never the key or any prompt or contract text) so that a
 * fallback to the rule pack is visible to whoever runs the deployment. The
 * error thrown upward carries only a generic, user-safe message.
 */
import { AppError } from "../core/errors";
import { env } from "../core/env";
import { logger } from "../core/logger";
import { buildUserPrompt, evidenceFor, SYSTEM_PROMPT } from "./prompts";
import { validateAnalysis } from "./schema";
import type { AiProvider, AnalysisInput, AnalysisResult } from "./provider";

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const TIMEOUT_MS = 60_000;
// Room for the model's own reasoning as well as the JSON answer: on current
// models thinking counts against max_tokens, and a cut-off reply fails parsing.
const MAX_TOKENS = 8192;

interface MessagesResponse {
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string | null;
}

interface ApiErrorBody {
  error?: { type?: unknown; message?: unknown };
  request_id?: unknown;
}

/** Reads the API's error envelope for the log. Never throws. */
async function describeFailure(response: Response) {
  let body: ApiErrorBody = {};
  try {
    body = (await response.json()) as ApiErrorBody;
  } catch {
    // Not JSON (e.g. a proxy page). The status alone still identifies it.
  }
  const str = (value: unknown) => (typeof value === "string" ? value : undefined);
  return {
    status: response.status,
    errorType: str(body.error?.type),
    // The API's own message describes the request problem (e.g. an unknown
    // model or an unsupported parameter); it does not echo the key or prompt.
    // The logger caps its length.
    apiMessage: str(body.error?.message),
    requestId: str(body.request_id) ?? response.headers.get("request-id") ?? undefined,
  };
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new AppError("ai_invalid_output", "The analysis did not return JSON.");
  }
  try {
    return JSON.parse(text.slice(start, end + 1)) as unknown;
  } catch {
    throw new AppError("ai_invalid_output", "The analysis returned malformed JSON.");
  }
}

export function createAnthropicProvider(): AiProvider {
  const apiKey = env.anthropicApiKey;

  return {
    name: "anthropic",
    model: env.anthropicModel,
    available: Boolean(apiKey),

    async analyze(input: AnalysisInput): Promise<AnalysisResult> {
      if (!apiKey)
        throw new AppError("ai_unavailable", "No model is configured for this deployment.");

      const startedAt = Date.now();
      let response: Response;
      try {
        response = await fetch(API_URL, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": API_VERSION,
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
          body: JSON.stringify({
            model: env.anthropicModel,
            max_tokens: MAX_TOKENS,
            system: SYSTEM_PROMPT,
            messages: [{ role: "user", content: buildUserPrompt(input) }],
          }),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        logger.error("ai.anthropic.request_failed", {
          model: env.anthropicModel,
          reason: timedOut ? "timeout" : "network",
          errorName: error instanceof Error ? error.name : typeof error,
        });
        throw new AppError("ai_unavailable", "The analysis service did not respond in time.", {
          cause: error,
        });
      }

      if (!response.ok) {
        logger.error("ai.anthropic.http_error", {
          model: env.anthropicModel,
          ...(await describeFailure(response)),
        });
        throw new AppError("ai_unavailable", "The analysis service is unavailable right now.");
      }

      const payload = (await response.json()) as MessagesResponse;
      if (payload.stop_reason === "refusal" || payload.stop_reason === "max_tokens") {
        logger.error("ai.anthropic.unusable_stop", {
          model: env.anthropicModel,
          stopReason: payload.stop_reason,
        });
        throw new AppError("ai_invalid_output", "The analysis did not return a complete answer.");
      }
      const text = (payload.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("");

      // A model answer is always held to the supplied evidence.
      const output = validateAnalysis(extractJson(text), {
        originalClause: input.clause.body,
        evidence: evidenceFor(input),
      });

      return {
        output,
        provider: "anthropic",
        model: env.anthropicModel,
        latencyMs: Date.now() - startedAt,
      };
    },
  };
}
