/**
 * Anthropic provider.
 *
 * A single Messages API call with the structured prompt, a prefilled `{` to keep
 * the reply to one JSON object, and a hard timeout. The response goes through
 * the same validation gate as every other provider before it can be stored.
 */
import { AppError } from "../core/errors";
import { env } from "../core/env";
import { buildUserPrompt, evidenceFor, SYSTEM_PROMPT } from "./prompts";
import { validateAnalysis } from "./schema";
import type { AiProvider, AnalysisInput, AnalysisResult } from "./provider";

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const TIMEOUT_MS = 60_000;

interface MessagesResponse {
  content?: Array<{ type: string; text?: string }>;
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
            max_tokens: 2048,
            temperature: 0.2,
            system: SYSTEM_PROMPT,
            messages: [
              { role: "user", content: buildUserPrompt(input) },
              // Prefill: the reply continues the JSON object rather than opening
              // with prose we would then have to strip.
              { role: "assistant", content: "{" },
            ],
          }),
        });
      } catch (error) {
        throw new AppError("ai_unavailable", "The analysis service did not respond in time.", {
          cause: error,
        });
      }

      if (!response.ok) {
        throw new AppError("ai_unavailable", `The analysis service returned ${response.status}.`, {
          details: { status: response.status },
        });
      }

      const payload = (await response.json()) as MessagesResponse;
      const text = (payload.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("");

      // A model answer is always held to the supplied evidence.
      const output = validateAnalysis(extractJson(`{${text}`), {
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
