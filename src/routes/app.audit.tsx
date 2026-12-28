import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { PageHeader } from "@/components/app-shell";
import { ActionButton, SelectInput } from "@/components/actions";
import { AsyncSection, EmptyState, Panel } from "@/components/panels";
import { RoleTag } from "@/components/status";
import { humanize } from "@/lib/format";
import { DateTime } from "@/components/time";
import { useAudit, auditQueryOptions } from "@/lib/api";

export const Route = createFileRoute("/app/audit")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(auditQueryOptions({ limit: PAGE_SIZE, offset: 0 })),
  head: () => ({
    meta: [
      { title: "Audit trail — Kindred" },
      {
        name: "description",
        content:
          "Who uploaded, analysed, reviewed and approved each contract change, with versions and reasons.",
      },
    ],
  }),
  component: Audit,
});

const ENTITY_TYPES = [
  { value: "", label: "Everything" },
  { value: "contract", label: "Contracts" },
  { value: "contract_version", label: "Contract versions" },
  { value: "compliance_issue", label: "Compliance issues" },
  { value: "ai_draft", label: "Drafts" },
  { value: "review", label: "Reviews" },
  { value: "regulatory_change", label: "Legal changes" },
  { value: "document", label: "Documents" },
  { value: "user", label: "Users" },
  { value: "session", label: "Sign-ins" },
];

const PAGE_SIZE = 50;

function Audit() {
  const [entityType, setEntityType] = useState("");
  const [page, setPage] = useState(0);

  const audit = useAudit({
    ...(entityType ? { entityType } : {}),
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });

  return (
    <>
      <PageHeader
        eyebrow="Evidence"
        title="Audit trail"
        description="Append-only. Every action on a contract, draft or decision is recorded with the person responsible, the version transition and the reason given."
      />

      <div className="px-5 py-8 sm:px-8">
        <SelectInput
          label="Filter"
          value={entityType}
          onChange={(event) => {
            setEntityType(event.target.value);
            setPage(0);
          }}
          className="max-w-xs"
        >
          {ENTITY_TYPES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectInput>

        <Panel className="mt-6">
          <div className="hidden grid-cols-[1fr_1fr_1.1fr_1.5fr_0.9fr] gap-4 border-b border-border bg-secondary/60 px-5 py-2.5 lg:grid">
            {["When", "Who", "Action", "Detail", "Version"].map((heading) => (
              <span key={heading} className="label-caps">
                {heading}
              </span>
            ))}
          </div>

          <AsyncSection
            query={audit}
            isEmpty={(data) => data.entries.length === 0}
            empty={<EmptyState title="Nothing recorded in this category yet" />}
          >
            {(data) => (
              <>
                <ul className="divide-y divide-border">
                  {data.entries.map((entry) => (
                    <li
                      key={entry.id}
                      className="grid gap-2 px-5 py-4 lg:grid-cols-[1fr_1fr_1.1fr_1.5fr_0.9fr] lg:items-start lg:gap-4"
                    >
                      <span className="font-mono text-xs text-muted-foreground">
                        <DateTime value={entry.timestamp} />
                      </span>
                      <span>
                        <span className="block text-sm font-medium text-ink">
                          {entry.actorLabel}
                        </span>
                        <span className="mt-0.5 block">
                          <RoleTag role={entry.actorRole} />
                        </span>
                      </span>
                      <span className="text-sm text-foreground">{entry.action}</span>
                      <span className="min-w-0">
                        <span className="block text-sm text-foreground">{entry.summary}</span>
                        <span className="block text-xs text-muted-foreground">
                          {humanize(entry.entityType)} · {entry.entityId}
                        </span>
                        {entry.reason && (
                          <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                            Reason: {entry.reason}
                          </span>
                        )}
                        {typeof entry.metadata["regulation"] === "string" &&
                          entry.metadata["regulation"] !== entry.reason && (
                            <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                              Regulation: {entry.metadata["regulation"]}
                            </span>
                          )}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {entry.fromVersion && <span>{entry.fromVersion} → </span>}
                        {entry.toVersion ? (
                          <span className="font-semibold text-ink">{entry.toVersion}</span>
                        ) : (
                          !entry.fromVersion && "—"
                        )}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3">
                  <p className="text-xs text-muted-foreground">
                    Showing {data.offset + 1}–
                    {Math.min(data.offset + data.entries.length, data.total)} of {data.total}{" "}
                    entries
                  </p>
                  <div className="flex gap-2">
                    <ActionButton
                      variant="secondary"
                      disabled={page === 0}
                      onClick={() => setPage((value) => Math.max(0, value - 1))}
                    >
                      Previous
                    </ActionButton>
                    <ActionButton
                      variant="secondary"
                      disabled={data.offset + data.entries.length >= data.total}
                      onClick={() => setPage((value) => value + 1)}
                    >
                      Next
                    </ActionButton>
                  </div>
                </div>
              </>
            )}
          </AsyncSection>
        </Panel>

        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Audit entries cannot be edited or deleted through the product. Contract wording and
          personal data are never written into an entry — only the identifiers needed to trace it.
        </p>
      </div>
    </>
  );
}
