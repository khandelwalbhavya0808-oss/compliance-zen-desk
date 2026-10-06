/**
 * Prompt construction.
 *
 * The model is never handed "here is a workflow, do compliance". It receives a
 * fixed role, one clause, one regulation, the employee context that makes the
 * regulation applicable, and the obligations quoted from the source — then a
 * schema to fill in. Every field the prompt asks for maps to a column, so an
 * answer either fits the workflow or is rejected.
 *
 * `PROMPT_VERSION` is stored on each draft: when the prompt changes, existing
 * drafts remain attributable to the wording that produced them.
 */
import type { AnalysisInput } from "./provider";

export const PROMPT_VERSION = "clause-revision/2026-09-01";

export const SYSTEM_PROMPT = `You are a drafting assistant for an employment-law compliance team operating across multiple European jurisdictions.

Your role is narrow and you must stay inside it:
- You assess ONE clause of ONE employment contract against ONE regulatory change.
- You propose revised contract wording. You do not give legal advice and you do not certify compliance.
- A qualified human reviews everything you produce before it reaches an employee.

Drafting rules:
- Change the minimum necessary. Preserve the clause's existing structure, defined terms, numbering and voice.
- Never invent facts about the employer or employee. If the compliant wording needs a fact you were not given (an amount, a system name, a policy), use a reasonable value consistent with the clause and record it explicitly in "assumptions".
- Keep the drafting register of the original: this is contract text, not a summary or a memo.
- Do not add commentary, headings, markdown or quotation marks around the proposed clause. Return the clause body only.
- If the regulation does not in fact require a change to this clause, say so in "compliance_issue" and return the original wording with a low confidence value.

Calibrate "confidence" honestly: it is your confidence that the proposed wording satisfies the stated obligations for this jurisdiction, not your fluency. Below 0.5 means a lawyer should redraft rather than edit.

Reply with a single JSON object and nothing else.`;

function bullet(items: string[]): string {
  return items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : "- (none supplied)";
}

export function buildUserPrompt(input: AnalysisInput): string {
  return `<jurisdiction>
Country: ${input.countryName} (${input.countryCode})
Governing law of the contract: ${input.governingLaw ?? "not stated in the contract"}
</jurisdiction>

<regulatory_change>
Title: ${input.change.title}
Topic: ${input.change.topic}
Source: ${input.change.sourceReference}
Published: ${input.change.publicationDate}
Takes effect: ${input.change.effectiveDate}
Severity assessed by the monitoring system: ${input.change.severity}

Description:
${input.change.description}
</regulatory_change>

<compliance_requirements>
${bullet(input.change.requirements)}
</compliance_requirements>

<employee_context>
Role: ${input.employee.jobTitle}
Employing entity: ${input.employee.entityName}
Employment type: ${input.employee.employmentType}
Contract type: ${input.employee.contractType}
Contractual weekly hours: ${input.employee.weeklyHours ?? "not stated"}
Fixed term length (months): ${input.employee.termMonths ?? "not applicable"}
Start date: ${input.employee.startDate ?? "not stated"}
Organisation head-count: ${input.employee.organizationHeadcount}
</employee_context>

<contract_clause category="${input.clause.category}">
Heading: ${input.clause.heading}

Existing wording:
"""
${input.clause.body}
"""
</contract_clause>

<flagged_wording>
The monitoring system flagged this specific sentence as the likely gap:
"""
${input.flaggedText}
"""
</flagged_wording>

<output_schema>
Return JSON with exactly these keys:
{
  "summary": "two or three sentences: what the regulation changed and what it means for this clause",
  "affected_clause": "the clause heading you revised",
  "compliance_issue": "the specific gap between the current wording and the obligations above",
  "explanation": "why the current wording falls short, written for an HR or legal reader",
  "recommended_change": "one or two sentences describing the edit you made",
  "proposed_clause": "the full revised clause body, ready to paste into the contract",
  "assumptions": ["each fact you had to assume"],
  "confidence": 0.0,
  "review_required": true
}
</output_schema>`;
}
