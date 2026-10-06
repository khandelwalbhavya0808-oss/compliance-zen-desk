/**
 * The contract between the model and the database.
 *
 * Nothing a model produces is stored until it parses against this schema *and*
 * passes the semantic checks below. A shape-valid answer that rewrites the whole
 * clause into something unrecognisable, or that hands back the original text
 * unchanged, is not a usable revision — so those are rejected too, and the
 * caller falls back to the jurisdiction's own remediation.
 */
import { z } from "zod";

import { AppError } from "../core/errors";

export const analysisSchema = z.object({
  summary: z.string().min(20).max(1200),
  affected_clause: z.string().min(3).max(200),
  compliance_issue: z.string().min(20).max(1200),
  explanation: z.string().min(20).max(3000),
  recommended_change: z.string().min(10).max(1500),
  proposed_clause: z.string().min(40).max(12000),
  assumptions: z.array(z.string().min(3).max(400)).max(8),
  confidence: z.number().min(0).max(1),
  review_required: z.boolean(),
});

export type AnalysisOutput = z.infer<typeof analysisSchema>;

export interface ValidationContext {
  originalClause: string;
}

/**
 * Semantic gate. Runs after the shape check and before anything is persisted.
 */
export function validateAnalysis(candidate: unknown, context: ValidationContext): AnalysisOutput {
  const parsed = analysisSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AppError(
      "ai_invalid_output",
      "The analysis came back in an unexpected shape and was discarded.",
      {
        fields: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    );
  }

  const output = parsed.data;
  const original = context.originalClause.trim();
  const proposed = output.proposed_clause.trim();

  if (proposed === original) {
    throw new AppError("ai_invalid_output", "The analysis proposed no change to the clause.");
  }

  // A revision that is a small multiple of the original is an amendment; an
  // order of magnitude larger is the model drifting into a new document.
  if (proposed.length > Math.max(original.length * 4, original.length + 3000)) {
    throw new AppError(
      "ai_invalid_output",
      "The proposed clause was far longer than the original and was discarded.",
    );
  }

  if (/\b(as an ai|i cannot|i'm sorry|language model)\b/i.test(proposed)) {
    throw new AppError("ai_invalid_output", "The analysis did not return usable contract wording.");
  }

  // Every draft is a draft. The model does not get to decide otherwise.
  return { ...output, review_required: true, proposed_clause: proposed };
}
