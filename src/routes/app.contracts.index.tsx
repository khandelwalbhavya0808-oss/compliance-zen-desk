import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowRight, Search, Upload } from "lucide-react";

import { PageHeader, RequirePermission, SampleTag } from "@/components/app-shell";
import { SelectInput } from "@/components/actions";
import { AsyncSection, EmptyState, Panel } from "@/components/panels";
import { ComplianceBadge, CountryTag } from "@/components/status";
import { formatDate } from "@/lib/format";
import {
  useContracts,
  contractsQueryOptions,
  useCountryDirectory,
  countryDirectoryQueryOptions,
} from "@/lib/api";
import { COMPLIANCE_STATUS_LABELS, type ComplianceStatus } from "@/shared/types";

export const Route = createFileRoute("/app/contracts/")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(contractsQueryOptions()),
      context.queryClient.ensureQueryData(countryDirectoryQueryOptions()),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Contracts — Kindred" },
      {
        name: "description",
        content:
          "Search employment contracts by country, employee and compliance status, with full version history.",
      },
    ],
  }),
  component: Contracts,
});

function Contracts() {
  const [search, setSearch] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [status, setStatus] = useState<"" | ComplianceStatus>("");

  const countries = useCountryDirectory();
  const contracts = useContracts({
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(countryCode ? { countryCode } : {}),
    ...(status ? { status } : {}),
  });

  return (
    <>
      <PageHeader
        eyebrow="Document library"
        title="Contracts"
        description="Every contract Kindred tracks, with its current version, the country it is governed by and any open compliance issue."
        actions={
          <RequirePermission permission="contracts:upload">
            <Link
              to="/app/contracts/upload"
              className="inline-flex items-center gap-2 rounded-md bg-espresso px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-ink"
            >
              <Upload className="h-4 w-4" /> Upload contract
            </Link>
          </RequirePermission>
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-56 flex-1">
            <span className="label-caps">Search</span>
            <Search className="absolute left-3 top-[2.15rem] h-4 w-4 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Employee, entity or contract title"
              className="mt-1.5 w-full rounded-md border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-terracotta"
            />
          </div>

          <SelectInput
            label="Country"
            value={countryCode}
            onChange={(event) => setCountryCode(event.target.value)}
            className="w-44"
          >
            <option value="">All countries</option>
            {(countries.data ?? []).map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </SelectInput>

          <SelectInput
            label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value as "" | ComplianceStatus)}
            className="w-44"
          >
            <option value="">All statuses</option>
            {(Object.keys(COMPLIANCE_STATUS_LABELS) as ComplianceStatus[]).map((key) => (
              <option key={key} value={key}>
                {COMPLIANCE_STATUS_LABELS[key]}
              </option>
            ))}
          </SelectInput>
        </div>

        <Panel className="mt-6">
          <div className="hidden grid-cols-[1.3fr_1fr_1.1fr_0.9fr_0.9fr_0.6fr] gap-4 border-b border-border bg-secondary/60 px-5 py-2.5 lg:grid">
            {["Employee", "Country", "Contract type", "Last reviewed", "Status", "Version"].map(
              (heading) => (
                <span key={heading} className="label-caps">
                  {heading}
                </span>
              ),
            )}
          </div>

          <AsyncSection
            query={contracts}
            isEmpty={(data) => data.contracts.length === 0}
            empty={
              <EmptyState
                title="No contracts match these filters"
                description="Clear the filters, or upload a contract to bring an employee into monitoring."
                action={
                  <RequirePermission permission="contracts:upload">
                    <Link
                      to="/app/contracts/upload"
                      className="rounded-md bg-espresso px-4 py-2 text-sm font-medium text-primary-foreground"
                    >
                      Upload a contract
                    </Link>
                  </RequirePermission>
                }
              />
            }
          >
            {(data) => (
              <>
                <ul className="divide-y divide-border">
                  {data.contracts.map((contract) => (
                    <li key={contract.id}>
                      <Link
                        to="/app/contracts/$contractId"
                        params={{ contractId: contract.id }}
                        className="group grid gap-2 px-5 py-4 transition-colors hover:bg-secondary/50 lg:grid-cols-[1.3fr_1fr_1.1fr_0.9fr_0.9fr_0.6fr] lg:items-center lg:gap-4"
                      >
                        <span className="min-w-0">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm font-medium text-ink">
                              {contract.employeeName}
                            </span>
                            <SampleTag sample={contract.isSample} />
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {contract.jobTitle} · {contract.entityName}
                          </span>
                        </span>
                        <CountryTag
                          code={contract.countryCode}
                          name={contract.countryName}
                          subdivision={contract.subdivisionName}
                        />
                        <span className="text-sm text-muted-foreground">
                          {contract.contractType}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {contract.lastReviewedAt
                            ? formatDate(contract.lastReviewedAt)
                            : "Not yet reviewed"}
                        </span>
                        <span className="flex items-center gap-2">
                          <ComplianceBadge status={contract.complianceStatus} />
                          {contract.openIssues > 0 && (
                            <span className="text-xs font-semibold text-terracotta">
                              {contract.openIssues} issue{contract.openIssues === 1 ? "" : "s"}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm text-ink">
                            {contract.versionLabel ?? "—"}
                          </span>
                          <ArrowRight className="hidden h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 lg:block" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
                  {data.contracts.length} of {data.total} contract{data.total === 1 ? "" : "s"}
                </p>
              </>
            )}
          </AsyncSection>
        </Panel>
      </div>
    </>
  );
}
