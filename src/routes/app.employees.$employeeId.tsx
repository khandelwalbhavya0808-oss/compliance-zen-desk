import { createFileRoute, Link } from "@tanstack/react-router";

import { PageHeader } from "@/components/app-shell";
import { AsyncSection, DefinitionRow, EmptyState, Panel, PanelBody } from "@/components/panels";
import {
  ComplianceBadge,
  CountryTag,
  InlineNote,
  IssueBadge,
  MonitoringTag,
} from "@/components/status";
import { formatDate, formatDateTime } from "@/lib/format";
import { useEmployee, employeeQueryOptions } from "@/lib/api";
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
        actions={employee && <ComplianceBadge status={employee.complianceStatus} />}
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
                            {formatDateTime(entry.timestamp)}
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
                      />
                      <div className="mt-1.5">
                        <MonitoringTag monitored={data.employee.monitored} />
                      </div>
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
