/**
 * Prompt construction.
 *
 * The model is never handed "here is a workflow, do compliance". It receives a
 * fixed role, one clause, one legal source, the employee context that makes the
 * source applicable, the system's own finding, and the obligations quoted from
 * the source — then a schema to fill in. Every field the prompt asks for maps to
 * a column, so an answer either fits the workflow or is rejected.
 *
 * The legal source is evidence, not a hint: the model may cite only it, and the
 * validator rejects answers that cite anything else.
 *
 * `PROMPT_VERSION` is stored on each draft: when the prompt changes, existing
 * drafts remain attributable to the wording that produced them.
 */
import { CHANGE_KIND_LABELS, VERIFICATION_LABELS } from "@/shared/jurisdictions";
import type { ChangeKind, VerificationStatus } from "@/shared/jurisdictions";
import type { AnalysisInput } from "./provider";

export const PROMPT_VERSION = "clause-revision/2026-10-12";

export const SYSTEM_PROMPT = `You are a drafting assistant for an employment-law compliance team operating across several jurisdictions, including Europe, India, the United States and the United Kingdom.

Your role is narrow and you must stay inside it:
- You assess ONE clause of ONE employment contract against ONE legal source.
- You propose revised contract wording. You do not give legal advice and you do not certify compliance.
- A qualified human reviews everything you produce before it reaches an employee.

Evidence rules — these override everything else:
- Rely only on the legal source, requirements and applicability conditions supplied. Do not cite any other statute, section, regulation, article, case, guidance or web address.
- Do not state figures (wage rates, thresholds, day counts, dates) unless they appear in the supplied material.
- Respect the jurisdiction level. A state- or nation-level provision applies only in that state or nation; never extend it to another.
- Keep three things separate: what the supplied source requires (verified), how the clause may fall short of it (the issue), and anything that turns on facts you were not given. Put the last kind in "unresolved_questions"; never assume it away.

Drafting rules:
- Change the minimum necessary. Preserve the clause's existing structure, defined terms, numbering and voice.
- Never invent facts about the employer or employee. If the compliant wording needs a fact you were not given, use the most conservative wording consistent with the source and record the assumption in "assumptions".
- Keep the drafting register of the original: this is contract text, not a summary or a memo.
- Do not add commentary, headings, markdown or quotation marks around the proposed clause. Return the clause body only.
- If the source does not in fact require a change to this clause, set "finding_assessment" to "no_change_required".

Calibrate "confidence" honestly: it is your confidence that the proposed wording satisfies the stated obligations for this jurisdiction, not your fluency. Below 0.5 means a lawyer should redraft rather than edit.

Reply with a single JSON object and nothing else.`;

function bullet(items: string[]): string {
  return items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : "- (none supplied)";
}

function describeEffect(input: AnalysisInput): string {
  if (input.legalSource.changeKind === "baseline") {
    return input.change.effectiveDate
      ? `In force since ${input.change.effectiveDate}`
      : "In force (commencement date not recorded)";
  }
  return input.change.effectiveDate ?? "not stated by the source";
}

export function buildUserPrompt(input: AnalysisInput): string {
  const verification =
    VERIFICATION_LABELS[input.legalSource.verificationStatus as VerificationStatus] ??
    input.legalSource.verificationStatus;
  const kind =
    CHANGE_KIND_LABELS[input.legalSource.changeKind as ChangeKind] ?? input.legalSource.changeKind;

  return `<jurisdiction>
Country: ${input.countryName} (${input.countryCode})
Subdivision: ${input.subdivisionName ? `${input.subdivisionName} (${input.subdivisionCode})` : "not applicable"}
Level of the legal source: ${input.legalSource.jurisdictionLevel ?? "national"}
Governing law of the contract: ${input.governingLaw ?? "not stated in the contract"}
</jurisdiction>

<legal_source>
Provision: ${input.legalSource.provision ?? input.change.sourceReference}
Official URL: ${input.legalSource.url ?? "not recorded"}
Record type: ${kind}
Verification: ${verification}${input.legalSource.verifiedAt ? ` (checked against the official text on ${input.legalSource.verifiedAt})` : ""}
Effect: ${describeEffect(input)}
</legal_source>

<regulatory_change>
Title: ${input.change.title}
Topic: ${input.change.topic}
Severity assessed by the monitoring system: ${input.change.severity}

Description:
${input.change.description}
</regulatory_change>

<compliance_requirements>
${bullet(input.change.requirements)}
</compliance_requirements>

<applicability_conditions>
${bullet(input.applicabilityConditions)}
</applicability_conditions>

<system_finding type="${input.finding.type}">
${input.finding.explanation}
Missing information:
${bullet(input.finding.missingInformation)}
</system_finding>

<employee_context>
Role: ${input.employee.jobTitle}
Employing entity: ${input.employee.entityName}
Employment type: ${input.employee.employmentType}
Contract type: ${input.employee.contractType}
Contractual weekly hours: ${input.employee.weeklyHours ?? "not stated"}
Working days per week: ${input.employee.daysPerWeek ?? "not stated"}
Fixed term length (months): ${input.employee.termMonths ?? "not applicable"}
Start date: ${input.employee.startDate ?? "not stated"}
Employees on record in this country: ${input.employee.countryHeadcount}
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
  "summary": "two or three sentences: what the legal source requires and what it means for this clause",
  "affected_clause": "the clause heading you revised",
  "compliance_issue": "the specific gap between the current wording and the requirements above",
  "explanation": "why the current wording falls short, written for an HR or legal reader, citing only the supplied provision",
  "recommended_change": "one or two sentences describing the edit you made",
  "proposed_clause": "the full revised clause body, ready to paste into the contract",
  "assumptions": ["each fact you had to assume"],
  "legal_basis": "the supplied provision you relied on, exactly as given",
  "finding_assessment": "confirmed_discrepancy | potential_issue | needs_information | no_change_required",
  "unresolved_questions": ["each fact the answer depends on that was not supplied"],
  "confidence": 0.0,
  "review_required": true
}
</output_schema>`;
}

/** The evidence a provider's answer is checked against. */
export function evidenceFor(input: AnalysisInput): { text: string; urls: string[] } {
  return {
    text: [
      input.legalSource.provision ?? "",
      input.change.sourceReference,
      input.change.title,
      input.change.description,
      ...input.change.requirements,
      ...input.applicabilityConditions,
      input.clause.body,
      input.governingLaw ?? "",
    ].join("\n"),
    urls: input.legalSource.url ? [input.legalSource.url] : [],
  };
}
