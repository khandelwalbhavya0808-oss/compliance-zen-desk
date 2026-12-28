import { AlertTriangle, Info } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  AI_DISCLAIMER,
  CHANGE_STATUS_LABELS,
  COMPLIANCE_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
  SEVERITY_LABELS,
  type ChangeStatus,
  type ComplianceStatus,
  type IssueStatus,
  type Severity,
} from "@/shared/types";
import {
  CHANGE_KIND_LABELS,
  FINDING_TYPE_LABELS,
  VERIFICATION_LABELS,
  type ChangeKind,
  type FindingType,
  type VerificationStatus,
} from "@/shared/jurisdictions";

const base =
  "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.07em]";
const dot = "h-1.5 w-1.5 rounded-full";

const TONE = {
  alert: { cls: "border-terracotta/30 bg-terracotta/10 text-terracotta", dotCls: "bg-terracotta" },
  progress: { cls: "border-ochre/40 bg-ochre/15 text-espresso", dotCls: "bg-ochre" },
  settled: { cls: "border-sage/30 bg-sage/12 text-sage", dotCls: "bg-sage" },
  quiet: { cls: "border-border bg-muted text-muted-foreground", dotCls: "bg-muted-foreground" },
} as const;

type Tone = keyof typeof TONE;

function Pill({
  tone,
  label,
  className,
}: {
  tone: Tone;
  label: string;
  className?: string | undefined;
}) {
  const style = TONE[tone];
  return (
    <span className={cn(base, style.cls, className)}>
      <span className={cn(dot, style.dotCls)} />
      {label}
    </span>
  );
}

const COMPLIANCE_TONE: Record<ComplianceStatus, Tone> = {
  compliant: "settled",
  action_needed: "alert",
  in_review: "progress",
  draft: "quiet",
  not_assessed: "quiet",
  archived: "quiet",
};

export function ComplianceBadge({
  status,
  className,
}: {
  status: ComplianceStatus;
  className?: string;
}) {
  return (
    <Pill
      tone={COMPLIANCE_TONE[status]}
      label={COMPLIANCE_STATUS_LABELS[status]}
      className={className}
    />
  );
}

const ISSUE_TONE: Record<IssueStatus, Tone> = {
  detected: "alert",
  analyzing: "progress",
  draft_generated: "alert",
  in_review: "progress",
  approved: "settled",
  rejected: "quiet",
  dismissed: "quiet",
};

export function IssueBadge({ status, className }: { status: IssueStatus; className?: string }) {
  return (
    <Pill tone={ISSUE_TONE[status]} label={ISSUE_STATUS_LABELS[status]} className={className} />
  );
}

const CHANGE_TONE: Record<ChangeStatus, Tone> = {
  detected: "alert",
  assessing: "progress",
  action_required: "alert",
  in_review: "progress",
  resolved: "settled",
  monitoring: "quiet",
};

export function ChangeBadge({ status, className }: { status: ChangeStatus; className?: string }) {
  return (
    <Pill tone={CHANGE_TONE[status]} label={CHANGE_STATUS_LABELS[status]} className={className} />
  );
}

const SEVERITY_CLASS: Record<Severity, string> = {
  high: "border-terracotta/30 bg-terracotta/10 text-terracotta",
  medium: "border-ochre/40 bg-ochre/15 text-espresso",
  low: "border-border bg-muted text-muted-foreground",
};

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <span className={cn(base, SEVERITY_CLASS[severity], className)}>
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

export function CountryTag({
  code,
  name,
  subdivision,
}: {
  code: string;
  name: string;
  /** State or nation name, for countries assessed below national level. */
  subdivision?: string | null | undefined;
}) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-foreground">
      <span className="inline-flex h-5 w-7 shrink-0 items-center justify-center rounded-[3px] border border-border bg-secondary font-mono text-[10px] font-semibold tracking-wide text-espresso">
        {code}
      </span>
      {subdivision ? (
        <span>
          {name}
          <span className="text-muted-foreground"> · {subdivision}</span>
        </span>
      ) : (
        name
      )}
    </span>
  );
}

const FINDING_TONE: Record<FindingType, Tone> = {
  discrepancy: "alert",
  potential_issue: "progress",
  needs_information: "progress",
};

/** What the rule concluded: a conflict, a possible one, or a missing fact. */
export function FindingBadge({ type, className }: { type: FindingType; className?: string }) {
  return <Pill tone={FINDING_TONE[type]} label={FINDING_TYPE_LABELS[type]} className={className} />;
}

const VERIFICATION_TONE: Record<VerificationStatus, Tone> = {
  verified: "settled",
  retrieved: "quiet",
  illustrative: "quiet",
  requires_verification: "progress",
};

/** How far a legal record has been checked against the official text. */
export function VerificationBadge({
  status,
  className,
}: {
  status: VerificationStatus;
  className?: string;
}) {
  return (
    <Pill
      tone={VERIFICATION_TONE[status]}
      label={VERIFICATION_LABELS[status]}
      className={className}
    />
  );
}

export function ChangeKindTag({ kind }: { kind: ChangeKind }) {
  return (
    <span className="rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-espresso">
      {CHANGE_KIND_LABELS[kind]}
    </span>
  );
}

export function RoleTag({ role }: { role: string }) {
  return (
    <span className="rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-espresso">
      {role}
    </span>
  );
}

export function DemoTag() {
  return (
    <span className="inline-flex items-center rounded-sm border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
      Sample data
    </span>
  );
}

export function MonitoringTag({ monitored }: { monitored: boolean }) {
  return monitored ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-sage">
      <span className="h-1.5 w-1.5 rounded-full bg-sage" />
      Monitored
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
      Not yet monitored
    </span>
  );
}

/**
 * Attached to every model-produced artefact. Deliberately plain and always
 * present: a reviewer must never have to work out whether wording came from a
 * lawyer or from a draft.
 */
export function AiDraftNotice({
  provider,
  model,
  className,
}: {
  provider?: string;
  model?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-md border border-ochre/40 bg-ochre/10 px-3.5 py-2.5 text-xs leading-relaxed text-espresso",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ochre" />
      <span>
        <strong className="font-semibold">{AI_DISCLAIMER}.</strong> This wording is a proposal for a
        qualified reviewer to check, edit or reject. It is not legal advice and does not confirm
        compliance.
        {provider && (
          <span className="mt-1 block font-mono text-[11px] text-muted-foreground">
            Generated by {provider}
            {model ? ` · ${model}` : ""}
          </span>
        )}
      </span>
    </div>
  );
}

export function ConfidenceMeter({ value }: { value: number }) {
  const percentage = Math.round(value * 100);
  const tone = percentage >= 85 ? "bg-sage" : percentage >= 60 ? "bg-ochre" : "bg-terracotta";
  return (
    <div className="flex items-center gap-2">
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
        <span
          className={cn("block h-full rounded-full", tone)}
          style={{ width: `${percentage}%` }}
        />
      </span>
      <span className="font-mono text-xs text-foreground">{percentage}%</span>
    </div>
  );
}

export function InlineNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
