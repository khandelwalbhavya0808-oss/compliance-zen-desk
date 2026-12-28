import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Search, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { PageHeader, RequirePermission, SampleTag } from "@/components/app-shell";
import { ActionButton, SelectInput, TextInput } from "@/components/actions";
import { AsyncSection, EmptyState, FormNotice, Panel, PanelBody } from "@/components/panels";
import { ComplianceBadge, CountryTag, InlineNote, MonitoringTag } from "@/components/status";
import {
  ApiRequestError,
  useCountryDirectory,
  useCreateEmployee,
  useEmployees,
  employeesQueryOptions,
  useEntities,
} from "@/lib/api";
import { EMPLOYMENT_TYPE_LABELS, type EmploymentType } from "@/shared/types";

export const Route = createFileRoute("/app/employees/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(employeesQueryOptions()),
  head: () => ({
    meta: [
      { title: "Employees — Kindred" },
      {
        name: "description",
        content:
          "Employees with their country, entity, contract status and open compliance issues.",
      },
    ],
  }),
  component: Employees,
});

function Employees() {
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [includeLeft, setIncludeLeft] = useState(false);

  const employees = useEmployees({
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(includeLeft ? { includeLeft: true } : {}),
  });

  return (
    <>
      <PageHeader
        eyebrow="Workforce"
        title="Employees"
        description="Only the employment facts a compliance decision depends on are stored — country, entity and contract type."
        actions={
          <RequirePermission permission="employees:write">
            <ActionButton
              variant="primary"
              onClick={() => setAdding((value) => !value)}
              icon={<UserPlus className="h-4 w-4" />}
            >
              {adding ? "Close" : "Add employee"}
            </ActionButton>
          </RequirePermission>
        }
      />

      <div className="px-5 py-8 sm:px-8">
        {adding && <AddEmployeeForm onDone={() => setAdding(false)} />}

        <div className="flex flex-wrap items-center gap-4">
          <div className="relative w-full max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, role or entity"
              className="w-full rounded-md border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-terracotta"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={includeLeft}
              onChange={(event) => setIncludeLeft(event.target.checked)}
              className="h-4 w-4 rounded border-border accent-terracotta"
            />
            Include people who have left
          </label>
        </div>

        <Panel className="mt-6">
          <div className="hidden grid-cols-[1.3fr_1fr_1.2fr_1fr_1fr] gap-4 border-b border-border bg-secondary/60 px-5 py-2.5 lg:grid">
            {["Employee", "Country", "Entity", "Contract", "Status"].map((heading) => (
              <span key={heading} className="label-caps">
                {heading}
              </span>
            ))}
          </div>

          <AsyncSection
            query={employees}
            isEmpty={(data) => data.length === 0}
            empty={
              <EmptyState
                title="No employees match that search"
                description="Add an employee to bring their contract into monitoring."
              />
            }
          >
            {(rows) => (
              <ul className="divide-y divide-border">
                {rows.map((employee) => (
                  <li key={employee.id}>
                    <Link
                      to="/app/employees/$employeeId"
                      params={{ employeeId: employee.id }}
                      className="grid gap-2 px-5 py-4 transition-colors hover:bg-secondary/50 lg:grid-cols-[1.3fr_1fr_1.2fr_1fr_1fr] lg:items-center lg:gap-4"
                    >
                      <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-medium text-ink">
                            {employee.name}
                          </span>
                          <SampleTag sample={employee.isSample} />
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {employee.jobTitle}
                        </span>
                      </span>
                      <span>
                        <CountryTag
                          code={employee.countryCode}
                          name={employee.countryName}
                          subdivision={employee.subdivisionName}
                        />
                        <span className="mt-0.5 block">
                          <MonitoringTag monitored={employee.monitored} />
                        </span>
                      </span>
                      <span className="text-sm text-muted-foreground">{employee.entityName}</span>
                      <span className="text-sm text-muted-foreground">
                        {employee.contractType ?? "No contract on file"}
                      </span>
                      <span className="flex items-center gap-2">
                        <ComplianceBadge status={employee.complianceStatus} />
                        {employee.openIssues > 0 && (
                          <span className="text-xs font-semibold text-terracotta">
                            {employee.openIssues} open
                          </span>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </AsyncSection>
        </Panel>
      </div>
    </>
  );
}

function AddEmployeeForm({ onDone }: { onDone: () => void }) {
  const countries = useCountryDirectory();
  const entities = useEntities();
  const create = useCreateEmployee();

  const [form, setForm] = useState({
    name: "",
    jobTitle: "",
    countryCode: "",
    subdivisionCode: "",
    entityId: "",
    employmentType: "permanent" as EmploymentType,
    startDate: "",
  });

  const fieldErrors = create.error instanceof ApiRequestError ? create.error.fieldErrors() : {};
  const selectedCountry = countries.data?.find((country) => country.code === form.countryCode);

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate(
      {
        name: form.name,
        jobTitle: form.jobTitle,
        countryCode: form.countryCode,
        subdivisionCode: form.subdivisionCode || null,
        entityId: form.entityId || null,
        employmentType: form.employmentType,
        startDate: form.startDate || null,
      },
      {
        onSuccess: (result) => {
          const payload = result as { monitored: boolean };
          toast.success(`${form.name} added`, {
            description: payload.monitored
              ? "Upload their contract to start checking it against local regulations."
              : "Kindred does not yet monitor this country, so no regulations will be checked automatically.",
          });
          onDone();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  }

  return (
    <Panel title="Add an employee" className="mb-6">
      <form onSubmit={submit}>
        <PanelBody className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput
              label="Full name"
              required
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              {...(fieldErrors["name"] ? { error: fieldErrors["name"] } : {})}
            />
            <TextInput
              label="Job title"
              required
              value={form.jobTitle}
              onChange={(event) => setForm({ ...form, jobTitle: event.target.value })}
              {...(fieldErrors["jobTitle"] ? { error: fieldErrors["jobTitle"] } : {})}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <SelectInput
              label="Country of employment"
              required
              value={form.countryCode}
              onChange={(event) =>
                setForm({ ...form, countryCode: event.target.value, subdivisionCode: "" })
              }
              {...(fieldErrors["countryCode"] ? { error: fieldErrors["countryCode"] } : {})}
            >
              <option value="">Select…</option>
              {(countries.data ?? []).map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                  {country.monitored ? "" : " (not yet monitored)"}
                </option>
              ))}
            </SelectInput>

            {selectedCountry && selectedCountry.subdivisions.length > 0 && (
              <SelectInput
                label={selectedCountry.subdivisionLabel ?? "Subdivision"}
                required
                value={form.subdivisionCode}
                onChange={(event) => setForm({ ...form, subdivisionCode: event.target.value })}
                {...(fieldErrors["subdivisionCode"]
                  ? { error: fieldErrors["subdivisionCode"] }
                  : {})}
              >
                <option value="">Select…</option>
                {selectedCountry.subdivisions.map((subdivision) => (
                  <option key={subdivision.code} value={subdivision.code}>
                    {subdivision.name}
                  </option>
                ))}
              </SelectInput>
            )}

            <SelectInput
              label="Employing entity"
              value={form.entityId}
              onChange={(event) => setForm({ ...form, entityId: event.target.value })}
            >
              <option value="">Not assigned</option>
              {(entities.data ?? []).map((entity) => (
                <option key={entity.id} value={entity.id}>
                  {entity.name}
                </option>
              ))}
            </SelectInput>

            <SelectInput
              label="Employment type"
              value={form.employmentType}
              onChange={(event) =>
                setForm({ ...form, employmentType: event.target.value as EmploymentType })
              }
            >
              {(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((type) => (
                <option key={type} value={type}>
                  {EMPLOYMENT_TYPE_LABELS[type]}
                </option>
              ))}
            </SelectInput>
          </div>

          <TextInput
            label="Start date"
            type="date"
            value={form.startDate}
            onChange={(event) => setForm({ ...form, startDate: event.target.value })}
            className="max-w-xs"
          />

          {selectedCountry && selectedCountry.subdivisions.length > 0 && (
            <InlineNote>
              Employment law in {selectedCountry.name} differs by{" "}
              {(selectedCountry.subdivisionLabel ?? "location").toLowerCase()}. National rules apply
              everywhere; local rules apply only where the employee works.
            </InlineNote>
          )}

          {selectedCountry && !selectedCountry.monitored && (
            <InlineNote>
              Kindred does not yet have a rule pack for {selectedCountry.name}. The employee and
              their contract will be stored and versioned, but no regulations are checked against
              them.
            </InlineNote>
          )}

          <FormNotice error={create.error} />

          <div className="flex gap-2">
            <ActionButton type="submit" variant="primary" loading={create.isPending}>
              Add employee
            </ActionButton>
            <ActionButton type="button" variant="quiet" onClick={onDone}>
              Cancel
            </ActionButton>
          </div>
        </PanelBody>
      </form>
    </Panel>
  );
}
