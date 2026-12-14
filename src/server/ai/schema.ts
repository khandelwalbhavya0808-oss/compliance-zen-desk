/**
 * The contract between the model and the database.
 *
 * Nothing a model produces is stored until it parses against this schema *and*
 * passes the semantic checks below. A shape-valid answer that rewrites the whole
 * clause into something unrecognisable, that hands back the original text
 * unchanged, or that cites law it was never given, is not a usable revision —
 * so those are rejected too, and the caller falls back to the jurisdiction's
 * own remediation.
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
  /** The supplied provision the revision relies on. */
  legal_basis: z.string().max(400).optional(),
  /** How the model reads the system's finding. */
  finding_assessment: z
    .enum(["confirmed_discrepancy", "potential_issue", "needs_information", "no_change_required"])
    .optional(),
  /** Facts the answer depends on that were not supplied. */
  unresolved_questions: z.array(z.string().min(3).max(400)).max(8).optional(),
});

export type AnalysisOutput = z.infer<typeof analysisSchema>;

export interface ValidationContext {
  originalClause: string;
  /**
   * When set, every legal citation and URL in the answer must be traceable to
   * this evidence (the supplied provision, requirements, change record and the
   * clause itself). Anything else is treated as fabricated.
   */
  evidence?:
    | {
        text: string;
        urls: string[];
      }
    | undefined;
}

const CITATION_PATTERNS: RegExp[] = [
  // §16600.5, §§ 16600, § 207(a)(1)
  /§{1,2}\s*(\d+(?:\.\d+)?[a-z]?)/gi,
  // section 86, s.86, ss. 53, regulation 13A, reg. 15, article 118, art. 34.9, rule 5
  /\b(?:sections?|ss?\.|regulations?|regs?\.|articles?|arts?\.|rules?)\s*(\d+(?:\.\d+)?[a-z]?)\b/gi,
  // 29 CFR 541, 29 C.F.R. Part 778, 29 U.S.C. 207
  /\b(\d+)\s*(?:C\.?F\.?R\.?|U\.?S\.?C\.?)\b/gi,
  /\b(?:C\.?F\.?R\.?|U\.?S\.?C\.?)\s*(?:Part\s*)?(?:§\s*)?(\d+(?:\.\d+)?)/gi,
  // Employment Rights Act 1996, Code on Social Security, 2020
  /\b(?:Act|Code|Order|Regulations),?\s+((?:18|19|20)\d{2})\b/g,
];

const URL_PATTERN = /https?:\/\/[^\s)"'<>\]]+/gi;

function normalise(token: string): string {
  return token.toLowerCase().replace(/[.,;:]+$/, "");
}

/** Citation tokens (section numbers, CFR parts, instrument years) found in `text`. */
export function extractCitations(text: string): string[] {
  const found = new Set<string>();
  for (const pattern of CITATION_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      if (match[1]) found.add(normalise(match[1]));
    }
  }
  return [...found];
}

/**
 * Citations in `answer` that the evidence does not contain. A token is
 * supported when it appears as a whole number/identifier in the evidence text.
 */
export function unsupportedCitations(answer: string, evidence: string): string[] {
  const haystack = evidence.toLowerCase();
  return extractCitations(answer).filter((token) => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return !new RegExp(`(^|[^0-9a-z.])${escaped}($|[^0-9a-z])`, "i").test(haystack);
  });
}

export function unsupportedUrls(answer: string, allowed: string[]): string[] {
  const urls = answer.match(URL_PATTERN) ?? [];
  return urls.filter(
    (url) => !allowed.some((permitted) => url.replace(/[.,;:]+$/, "").startsWith(permitted)),
  );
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

  if (output.finding_assessment === "no_change_required") {
    throw new AppError(
      "ai_invalid_output",
      "The analysis concluded no change is required, so there is no revision to review.",
    );
  }

  if (context.evidence) {
    const answer = [
      output.summary,
      output.compliance_issue,
      output.explanation,
      output.recommended_change,
      output.proposed_clause,
      output.legal_basis ?? "",
      ...output.assumptions,
    ].join("\n");

    const citations = unsupportedCitations(answer, context.evidence.text);
    if (citations.length > 0) {
      throw new AppError(
        "ai_invalid_output",
        "The analysis cited legal provisions that were not in the verified source and was discarded.",
        { details: { unsupported: citations.slice(0, 5).join(", ") } },
      );
    }

    const urls = unsupportedUrls(answer, context.evidence.urls);
    if (urls.length > 0) {
      throw new AppError(
        "ai_invalid_output",
        "The analysis referred to a web address other than the official source and was discarded.",
      );
    }
  }

  const assumptions = [
    ...output.assumptions,
    ...(output.unresolved_questions ?? []).map((question) => `Unresolved: ${question}`),
  ].slice(0, 8);

  // Every draft is a draft. The model does not get to decide otherwise.
  return { ...output, assumptions, review_required: true, proposed_clause: proposed };
}
