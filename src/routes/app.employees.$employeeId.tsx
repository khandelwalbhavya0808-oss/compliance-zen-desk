import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { PageHeader, RequirePermission, SampleTag } from "@/components/app-shell";
import { ActionButton, TextareaInput, TextInput } from "@/components/actions";
import {
  AsyncSection,
  DefinitionRow,
  EmptyState,
  FormNotice,
  Panel,
  PanelBody,
} from "@/components/panels";
import {
  ComplianceBadge,
  CountryTag,
  InlineNote,
  IssueBadge,
  MonitoringTag,
} from "@/components/status";
import { formatDate } from "@/lib/format";
import { DateTime } from "@/components/time";
import {
  useDeleteEmployee,
  useEmployee,
  employeeQueryOptions,
  useMarkEmployeeLeft,
  useReinstateEmployee,
} from "@/lib/api";
import { EMPLOYMENT_TYPE_LABELS } from "@/shared/types";

export const Route = createFileRoute("/app/employees/$employeeId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(employeeQueryOptions(params.employeeId)),
  head: () => ({ meta: [{ title: "Employee — Kindred" }, { name: "robots", content: "noindex" }] }),
  component: EmployeeDetail,
});

function EmployeeDetail() {
  const { employeeId } = Route.useParams();
  const query = useEmployee(employeeId);
  const employee = query.data?.employee;

  return (
    <>
      <PageHeader
        eyebrow={employee ? `${employee.jobTitle} · ${employee.entityName}` : "Employee"}
        title={employee?.name ?? "Employee"}
        description="Compliance-relevant employment details only."
        back={{ to: "/app/employees", label: "All employees" }}
        actions={
          employee && (
            <>
              <SampleTag sample={employee.isSample} />
              <ComplianceBadge status={employee.complianceStatus} />
            </>
          )
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <AsyncSection query={query} empty={null} loadingLabel="Loading the employee">
          {(data) => (
            <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
              <div className="space-y-6">
                <Panel
                  title="Open compliance issues"
                  description="Regulations matched to a clause of this employee's contract."
                >
                  {data.issues.length === 0 ? (
                    <EmptyState
                      title="No open issues"
                      description={
                        data.employee.monitored
                          ? "Nothing in the monitored regulations requires a change to this contract."
                          : "Kindred does not yet monitor this country, so no regulations are being checked."
                      }
                    />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.issues.map((issue) => (
                        <li key={issue.id}>
                          <Link
                            to="/app/issues/$issueId"
                            params={{ issueId: issue.id }}
                            className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 transition-colors hover:bg-secondary/50"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium text-ink">
                                {issue.clauseHeading}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {issue.changeTitle} · effective {formatDate(issue.effectiveDate)}
                              </span>
                            </span>
                            <IssueBadge status={issue.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="Contracts">
                  {data.contracts.length === 0 ? (
                    <EmptyState
                      title="No contract on file"
                      description="Upload this employee's contract to bring it into monitoring."
                      action={
                        <Link
                          to="/app/contracts/upload"
                          search={{ employeeId: data.employee.id }}
                          className="rounded-md bg-espresso px-4 py-2 text-sm font-medium text-primary-foreground"
                        >
                          Upload a contract
                        </Link>
                      }
                    />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.contracts.map((contract) => (
                        <li key={contract.id}>
                          <Link
                            to="/app/contracts/$contractId"
                            params={{ contractId: contract.id }}
                            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-secondary/50"
                          >
                            <span className="min-w-0">
                              <span className="block text-sm font-medium text-ink">
                                {contract.title}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {contract.contractType} · {contract.versionCount} version
                                {contract.versionCount === 1 ? "" : "s"}
                              </span>
                            </span>
                            <span className="flex items-center gap-3">
                              <span className="font-mono text-sm text-ink">
                                {contract.versionLabel ?? "—"}
                              </span>
                              <ComplianceBadge status={contract.complianceStatus} />
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel title="History">
                  {data.history.length === 0 ? (
                    <EmptyState title="Nothing recorded yet" />
                  ) : (
                    <ul className="divide-y divide-border">
                      {data.history.map((entry) => (
                        <li
                          key={entry.id}
                          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-sm"
                        >
                          <span className="font-mono text-xs text-muted-foreground">
                            <DateTime value={entry.timestamp} />
                          </span>
                          <span className="text-foreground">{entry.action}</span>
                          <span className="text-xs text-muted-foreground">
                            by {entry.actorLabel}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <aside className="space-y-6">
                <Panel title="Employment details">
                  <PanelBody>
                    <div className="mb-4">
                      <CountryTag
                        code={data.employee.countryCode}
                        name={data.employee.countryName}
                        subdivision={data.employee.subdivisionName}
                      />
                      <div className="mt-1.5">
                        <MonitoringTag monitored={data.employee.monitored} />
                      </div>
                      {data.employee.assessmentGap && (
                        <div className="mt-3">
                          <InlineNote>Not assessed. {data.employee.assessmentGap}</InlineNote>
                        </div>
                      )}
                    </div>
                    <dl className="space-y-3">
                      <DefinitionRow label="Entity" value={data.employee.entityName} />
                      <DefinitionRow
                        label="Employment type"
                        value={EMPLOYMENT_TYPE_LABELS[data.employee.employmentType]}
                      />
                      <DefinitionRow
                        label="Start date"
                        value={formatDate(data.employee.startDate)}
                      />
                      <DefinitionRow label="Status" value={data.employee.status} />
                    </dl>
                  </PanelBody>
                </Panel>

                <EmploymentStatusPanel employee={data.employee} />

                <Panel title="Data held">
                  <PanelBody>
                    <InlineNote>
                      Kindred stores the employment facts a regulation depends on — country, entity,
                      contract type and hours. No pay data, identifiers or personal records beyond
                      the contract itself.
                    </InlineNote>
                  </PanelBody>
                </Panel>
              </aside>
            </div>
          )}
        </AsyncSection>
      </div>
    </>
  );
}

/**
 * Leaving and removal. "Mark as left" keeps the record and its history;
 * "Delete permanently" is for records added by mistake and needs the name
 * typed to confirm. The server enforces the same permissions.
 */
function EmploymentStatusPanel({
  employee,
}: {
  employee: { id: string; name: string; status: string; leftOn: string | null };
}) {
  const navigate = useNavigate();
  const markLeft = useMarkEmployeeLeft();
  const reinstate = useReinstateEmployee();
  const remove = useDeleteEmployee();

  const [leaving, setLeaving] = useState(false);
  const [leftOn, setLeftOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState("");

  const hasLeft = employee.status === "left";
  const nameMatches = confirmName.trim() === employee.name.trim();

  function submitLeave(event: FormEvent) {
    event.preventDefault();
    markLeft.mutate(
      { employeeId: employee.id, leftOn, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      {
        onSuccess: (result) => {
          toast.success(`${employee.name} marked as left`, {
            description: `${result.contractsArchived} contract${result.contractsArchived === 1 ? "" : "s"} archived · ${result.issuesClosed} open issue${result.issuesClosed === 1 ? "" : "s"} closed.`,
          });
          setLeaving(false);
        },
      },
    );
  }

  function submitDelete(event: FormEvent) {
    event.preventDefault();
    remove.mutate(
      { employeeId: employee.id, confirmName },
      {
        onSuccess: () => {
          toast.success(`${employee.name} deleted`);
          void navigate({ to: "/app/employees" });
        },
      },
    );
  }

  return (
    <Panel title="Employment status">
      <PanelBody className="space-y-4">
        {hasLeft ? (
          <>
            <p className="text-sm leading-relaxed text-foreground">
              Left on {formatDate(employee.leftOn)}. Their contract is archived and no longer
              checked; its history is kept.
            </p>
            <RequirePermission permission="employees:write">
              <FormNotice error={reinstate.error} />
              <ActionButton
                variant="secondary"
                loading={reinstate.isPending}
                onClick={() =>
                  reinstate.mutate(
                    { employeeId: employee.id },
                    {
                      onSuccess: (result) =>
                        toast.success(`${employee.name} reinstated`, {
                          description: `${result.issuesReopened} issue${result.issuesReopened === 1 ? "" : "s"} reopened.`,
                        }),
                    },
                  )
                }
              >
                Reinstate
              </ActionButton>
            </RequirePermission>
          </>
        ) : (
          <RequirePermission
            permission="employees:write"
            fallback={<p className="text-sm text-muted-foreground">Active employee.</p>}
          >
            {leaving ? (
              <form onSubmit={submitLeave} className="space-y-3">
                <TextInput
                  label="Last day of employment"
                  type="date"
                  required
                  value={leftOn}
                  onChange={(event) => setLeftOn(event.target.value)}
                />
                <TextareaInput
                  label="Reason (optional)"
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                <InlineNote>
                  Their contract is archived and open issues are closed. Their history is kept, and
                  you can reinstate them later.
                </InlineNote>
                <FormNotice error={markLeft.error} />
                <div className="flex flex-wrap gap-2">
                  <ActionButton type="submit" variant="primary" loading={markLeft.isPending}>
                    Mark as left
                  </ActionButton>
                  <ActionButton type="button" variant="quiet" onClick={() => setLeaving(false)}>
                    Cancel
                  </ActionButton>
                </div>
              </form>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Active employee.</p>
                <ActionButton variant="secondary" onClick={() => setLeaving(true)}>
                  Mark as left
                </ActionButton>
              </>
            )}
          </RequirePermission>
        )}

        <RequirePermission permission="employees:delete">
          <div className="space-y-3 border-t border-border pt-4">
            {deleting ? (
              <form onSubmit={submitDelete} className="space-y-3">
                <InlineNote>
                  This permanently erases {employee.name}, their contracts, versions, compliance
                  issues and stored files. It cannot be undone. Use it only for a record added by
                  mistake; for a leaver, mark them as left instead.
                </InlineNote>
                <TextInput
                  label={`Type "${employee.name}" to confirm`}
                  value={confirmName}
                  onChange={(event) => setConfirmName(event.target.value)}
                  autoComplete="off"
                />
                <FormNotice error={remove.error} />
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    type="submit"
                    variant="danger"
                    loading={remove.isPending}
                    disabled={!nameMatches}
                  >
                    Delete permanently
                  </ActionButton>
                  <ActionButton
                    type="button"
                    variant="quiet"
                    onClick={() => {
                      setDeleting(false);
                      setConfirmName("");
                    }}
                  >
                    Cancel
                  </ActionButton>
                </div>
              </form>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">Added by mistake?</p>
                <ActionButton variant="danger" onClick={() => setDeleting(true)}>
                  Delete permanently
                </ActionButton>
              </>
            )}
          </div>
        </RequirePermission>
      </PanelBody>
    </Panel>
  );
}
