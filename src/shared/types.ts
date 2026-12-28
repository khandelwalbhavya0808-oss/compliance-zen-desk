/**
 * Vocabulary shared by the server and the interface.
 *
 * This module is deliberately free of server imports so route components can
 * use the same unions and labels the database stores, and the two can never
 * drift apart.
 */

export const ROLES = ["owner", "admin", "legal", "hr", "reviewer", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  legal: "Legal",
  hr: "HR",
  reviewer: "Reviewer",
  viewer: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full control of the organisation, billing and users.",
  admin: "Manages settings, users, employees and contracts.",
  legal: "Approves clause changes and publishes new contract versions.",
  hr: "Manages employees and uploads contracts; requests reviews.",
  reviewer: "Comments on drafts and sends them back for edits.",
  viewer: "Read-only access to compliance status and history.",
};

export type Severity = "high" | "medium" | "low";

export const SEVERITY_LABELS: Record<Severity, string> = {
  high: "High impact",
  medium: "Medium",
  low: "Low",
};

/** Lifecycle of the contract record itself. */
export type ContractLifecycle = "draft" | "active" | "archived";

/** Derived from open compliance issues — what the interface shows as status. */
export type ComplianceStatus =
  "compliant" | "action_needed" | "in_review" | "draft" | "not_assessed" | "archived";

/**
 * "compliant" means no open issue against the verified rules that apply — not a
 * certificate of compliance — so the label says exactly that. A contract no
 * verified rule has been run against is "not assessed", never compliant.
 */
export const COMPLIANCE_STATUS_LABELS: Record<ComplianceStatus, string> = {
  compliant: "No open issues",
  action_needed: "Action needed",
  in_review: "In review",
  draft: "Draft",
  not_assessed: "Not assessed",
  archived: "Archived (left)",
};

/**
 * The review workflow. A contract version is only ever replaced by a human
 * moving an issue to `approved`; nothing in the system writes a live contract
 * on its own.
 */
export const ISSUE_STATUSES = [
  "detected",
  "analyzing",
  "draft_generated",
  "in_review",
  "approved",
  "rejected",
  "dismissed",
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  detected: "Detected",
  analyzing: "Analysing",
  draft_generated: "Draft generated",
  in_review: "Human review",
  approved: "Approved",
  rejected: "Rejected",
  dismissed: "Dismissed",
};

/** Status of a regulatory change across the whole organisation. */
export type ChangeStatus =
  "detected" | "assessing" | "action_required" | "in_review" | "resolved" | "monitoring";

export const CHANGE_STATUS_LABELS: Record<ChangeStatus, string> = {
  detected: "Detected",
  assessing: "Assessing",
  action_required: "Needs review",
  in_review: "In review",
  resolved: "Resolved",
  monitoring: "Monitoring",
};

export const CLAUSE_CATEGORIES = [
  "parties",
  "position",
  "compensation",
  "working_hours",
  "leave",
  "probation",
  "termination",
  "notice_period",
  "benefits",
  "employee_rights",
  "confidentiality",
  "non_compete",
  "governing_law",
  "remote_work",
  "data_protection",
  "other",
] as const;
export type ClauseCategory = (typeof CLAUSE_CATEGORIES)[number];

export const CLAUSE_CATEGORY_LABELS: Record<ClauseCategory, string> = {
  parties: "Parties",
  position: "Position & duties",
  compensation: "Compensation",
  working_hours: "Working hours",
  leave: "Leave",
  probation: "Probation",
  termination: "Termination",
  notice_period: "Notice periods",
  benefits: "Benefits",
  employee_rights: "Employee rights",
  confidentiality: "Confidentiality",
  non_compete: "Non-compete",
  governing_law: "Governing law",
  remote_work: "Remote work",
  data_protection: "Data protection",
  other: "Other",
};

export const NOTIFICATION_TYPES = [
  "regulatory_change_detected",
  "contract_affected",
  "ai_draft_ready",
  "review_required",
  "contract_approved",
  "effective_date_upcoming",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  regulatory_change_detected: "New legal change",
  contract_affected: "Contract potentially affected",
  ai_draft_ready: "Draft ready",
  review_required: "Review required",
  contract_approved: "Contract approved",
  effective_date_upcoming: "Upcoming effective date",
};

export const NOTIFICATION_TYPE_DESCRIPTIONS: Record<NotificationType, string> = {
  regulatory_change_detected: "A monitored source published an employment-law change.",
  contract_affected: "A change was matched to a contract you are responsible for.",
  ai_draft_ready: "A drafted clause revision is waiting for review.",
  review_required: "A draft needs a legal decision before its effective date.",
  contract_approved: "A reviewer approved a revision and a new version was published.",
  effective_date_upcoming: "A regulation takes effect within 30 days.",
};

export type EmploymentType = "permanent" | "fixed_term" | "part_time" | "contractor";

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  permanent: "Permanent",
  fixed_term: "Fixed term",
  part_time: "Part time",
  contractor: "Contractor",
};

export type ReviewDecision = "approved" | "rejected" | "changes_requested";

export const REVIEW_DECISION_LABELS: Record<ReviewDecision, string> = {
  approved: "Approved",
  rejected: "Rejected",
  changes_requested: "Sent back for edits",
};

/** The standard disclaimer attached to every model-produced artefact. */
export const AI_DISCLAIMER = "AI-generated draft — requires human/legal review";
