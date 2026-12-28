import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Download, FileText, FileUp, Upload } from "lucide-react";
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
import { formatDate, humanize } from "@/lib/format";
import { DateTime } from "@/components/time";
import {
  useAddContractVersion,
  useContract,
  contractQueryOptions,
  useContractVersion,
  useDownloadDocument,
  useUploadConstraints,
} from "@/lib/api";
import { CLAUSE_CATEGORY_LABELS, type ClauseCategory } from "@/shared/types";

export const Route = createFileRoute("/app/contracts/$contractId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(contractQueryOptions(params.contractId)),
  head: () => ({ meta: [{ title: "Contract — Kindred" }, { name: "robots", content: "noindex" }] }),
  component: ContractDetail,
});

const ORIGIN_LABELS: Record<string, string> = {
  upload: "Uploaded",
  ai_revision: "Approved revision",
  manual: "Entered manually",
};

function ContractDetail() {
  const { contractId } = Route.useParams();
  const query = useContract(contractId);
  const download = useDownloadDocument();

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [addingVersion, setAddingVersion] = useState(false);
  const currentVersionId = query.data?.versions.find((version) => version.isCurrent)?.id;
  const viewingId = selectedVersionId ?? currentVersionId;
  const version = useContractVersion(viewingId);

  const contract = query.data?.contract;

  return (
    <>
      <PageHeader
        eyebrow={contract ? `${contract.entityName} · ${contract.contractType}` : "Contract"}
        title={contract?.title ?? "Contract"}
        description={
          contract
            ? `Uploaded ${formatDate(contract.uploadedAt)} · ${contract.versionCount} version${contract.versionCount === 1 ? "" : "s"} on file.`
            : undefined
        }
        back={{ to: "/app/contracts", label: "All contracts" }}
        actions={
          contract && (
            <>
              <SampleTag sample={contract.isSample} />
              <ComplianceBadge status={contract.complianceStatus} />
            </>
          )
        }
      />

      <div className="px-5 py-8 sm:px-8">
        <AsyncSection query={query} empty={null} loadingLabel="Loading the contract">
          {(data) => (
            <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
              <div className="space-y-6">
                <Panel
                  title="Open compliance issues"
                  description="Regulations that reach a clause of this contract."
                >
                  {data.issues.filter((issue) => issue.status !== "dismissed").length === 0 ? (
                    <EmptyState
                      title="No open issues"
                      description="Nothing in the monitored regulations requires a change to this contract."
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
                                {issue.changeTopic} · effective {formatDate(issue.effectiveDate)}
                              </span>
                            </span>
                            <IssueBadge status={issue.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>

                <Panel
                  title="Version history"
                  description="Append-only. Approving a revision publishes a new version; earlier ones stay retrievable."
                  action={
                    <RequirePermission permission="contracts:update">
                      <ActionButton
                        variant="secondary"
                        onClick={() => setAddingVersion((value) => !value)}
                        icon={<Upload className="h-4 w-4" />}
                      >
                        {addingVersion ? "Close" : "Upload a new version"}
                      </ActionButton>
                    </RequirePermission>
                  }
                >
                  {addingVersion && (
                    <AddVersionForm
                      contractId={contractId}
                      currentVersionLabel={data.contract.versionLabel}
                      onDone={() => setAddingVersion(false)}
                    />
                  )}
                  <ul className="divide-y divide-border">
                    {data.versions.map((entry) => (
                      <li
                        key={entry.id}
                        className={
                          "flex flex-wrap items-center justify-between gap-3 px-5 py-4 " +
                          (entry.id === viewingId ? "bg-secondary/50" : "")
                        }
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                            <span className="font-mono text-sm font-semibold text-ink">
                              {entry.label}
                            </span>
                            {entry.isCurrent && (
                              <span className="rounded-sm border border-sage/30 bg-sage/12 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-sage">
                                Current
                              </span>
                            )}
                            <span className="text-xs text-muted-foreground">
                              <DateTime value={entry.createdAt} />
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-foreground">{entry.note ?? "—"}</p>
                          <p className="text-xs text-muted-foreground">
                            {ORIGIN_LABELS[entry.origin] ?? humanize(entry.origin)}
                            {entry.createdByName ? ` by ${entry.createdByName}` : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <ActionButton
                            variant={entry.id === viewingId ? "primary" : "secondary"}
                            onClick={() => setSelectedVersionId(entry.id)}
                            icon={<FileText className="h-4 w-4" />}
                          >
                            {entry.id === viewingId ? "Viewing" : "View text"}
                          </ActionButton>
                          {entry.documentId && (
                            <RequirePermission permission="documents:download">
                              <ActionButton
                                variant="quiet"
                                loading={
                                  download.isPending && download.variables === entry.documentId
                                }
                                onClick={() =>
                                  download.mutate(entry.documentId as string, {
                                    onSuccess: (filename) =>
                                      toast.success(`Downloaded ${filename}`),
                                    onError: (error) => toast.error(error.message),
                                  })
                                }
                                icon={<Download className="h-4 w-4" />}
                              >
                                Original
                              </ActionButton>
                            </RequirePermission>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>

                <Panel
                  title="Clauses identified"
                  description="The document pipeline segments the contract and classifies each clause; the compliance engine works from these categories."
                >
                  <AsyncSection
                    query={version}
                    isEmpty={(data) => data.sections.length === 0}
                    empty={
                      <EmptyState
                        title="No clauses were identified"
                        description="The text could not be segmented into recognisable clauses."
                      />
                    }
                  >
                    {(payload) => (
                      <ul className="divide-y divide-border">
                        {payload.sections.map((section) => (
                          <li key={section.id} className="px-5 py-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <span className="text-sm font-medium text-ink">
                                {section.heading}
                              </span>
                              <span className="flex items-center gap-3">
                                <span className="rounded-sm border border-border bg-secondary px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-espresso">
                                  {CLAUSE_CATEGORY_LABELS[section.category as ClauseCategory] ??
                                    humanize(section.category)}
                                </span>
                                <span className="font-mono text-xs text-muted-foreground">
                                  {Math.round(section.confidence * 100)}%
                                </span>
                              </span>
                            </div>
                            <p className="mt-2 whitespace-pre-line font-mono text-[13px] leading-[1.8] text-muted-foreground">
                              {section.body}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </AsyncSection>
                </Panel>

                <Panel title="Activity on this contract">
                  {data.history.length === 0 ? (
                    <EmptyState title="No activity recorded yet" />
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
                          {entry.toVersion && (
                            <span className="font-mono text-xs font-semibold text-sage">
                              {entry.fromVersion ? `${entry.fromVersion} → ` : ""}
                              {entry.toVersion}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>

              <aside className="space-y-6">
                <Panel title="Employment">
                  <PanelBody>
                    <div className="mb-4">
                      <CountryTag
                        code={data.contract.countryCode}
                        name={data.contract.countryName}
                        subdivision={data.contract.subdivisionName}
                      />
                      <div className="mt-1.5">
                        <MonitoringTag monitored={data.contract.monitored} />
                      </div>
                      {data.contract.assessmentGap && (
                        <div className="mt-3">
                          <InlineNote>Not assessed. {data.contract.assessmentGap}</InlineNote>
                        </div>
                      )}
                    </div>
                    <dl className="space-y-3">
                      <DefinitionRow
                        label="Employee"
                        value={
                          <Link
                            to="/app/employees/$employeeId"
                            params={{ employeeId: data.contract.employeeId }}
                            className="text-terracotta hover:underline"
                          >
                            {data.contract.employeeName}
                          </Link>
                        }
                      />
                      <DefinitionRow label="Role" value={data.contract.jobTitle} />
                      <DefinitionRow label="Entity" value={data.contract.entityName} />
                      <DefinitionRow label="Type" value={data.contract.contractType} />
                      <DefinitionRow
                        label="Current version"
                        value={data.contract.versionLabel ?? "—"}
                      />
                      <DefinitionRow
                        label="Last reviewed"
                        value={
                          data.contract.lastReviewedAt
                            ? formatDate(data.contract.lastReviewedAt)
                            : "—"
                        }
                      />
                    </dl>
                    {!data.contract.monitored && (
                      <div className="mt-4 border-t border-border pt-4">
                        <InlineNote>
                          Kindred does not yet have a rule pack for {data.contract.countryName}.
                          This contract is stored and versioned, but no regulations are checked
                          against it.
                        </InlineNote>
                      </div>
                    )}
                  </PanelBody>
                </Panel>

                <Panel title="Document handling">
                  <PanelBody>
                    <InlineNote>
                      Original files are encrypted at rest and only served to members of this
                      organisation. Every download is written to the audit trail.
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
 * The "or upload a new version on an existing contract" path the upload
 * page's own empty state promises — a re-signed or corrected copy, kept as a
 * new append-only version rather than replacing anything.
 */
function AddVersionForm({
  contractId,
  currentVersionLabel,
  onDone,
}: {
  contractId: string;
  currentVersionLabel: string | null;
  onDone: () => void;
}) {
  const constraints = useUploadConstraints();
  const addVersion = useAddContractVersion();

  const [mode, setMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState("");
  const [note, setNote] = useState("");

  const accepted = constraints.data?.acceptedExtensions.join(", ") ?? ".pdf, .docx, .txt, .md";
  const maxMb = constraints.data ? Math.round(constraints.data.maxBytes / (1024 * 1024)) : 10;

  function submit(event: FormEvent) {
    event.preventDefault();

    const form = new FormData();
    form.set("contractId", contractId);
    form.set("note", note.trim() || "New version uploaded");
    if (mode === "file" && file) form.set("file", file);
    if (mode === "text" && pastedText.trim()) form.set("text", pastedText);

    addVersion.mutate(form, {
      onSuccess: (result) => {
        toast.success(`Contract updated to ${result.label}`, {
          description:
            result.issuesCreated > 0
              ? `${result.issuesCreated} compliance issue${result.issuesCreated === 1 ? "" : "s"} opened against this version.`
              : "No open regulation affects this version.",
        });
        onDone();
      },
      onError: (error) => toast.error(error.message),
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 border-b border-border bg-secondary/30 px-5 py-5">
      <p className="text-sm text-muted-foreground">
        Adds a new version on top of {currentVersionLabel ?? "the current version"}. The document
        goes through the same extraction and compliance check as a first upload.
      </p>

      <div className="flex gap-1 rounded-md border border-border bg-secondary p-1">
        {(["file", "text"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setMode(option)}
            className={
              "flex-1 rounded-[4px] px-3 py-1.5 text-sm transition-colors " +
              (mode === option ? "bg-card font-medium text-ink shadow-sm" : "text-muted-foreground")
            }
          >
            {option === "file" ? "Upload a file" : "Paste the text"}
          </button>
        ))}
      </div>

      {mode === "file" ? (
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-card px-6 py-8 text-center transition-colors hover:border-terracotta">
          <FileUp className="h-5 w-5 text-muted-foreground" />
          <span className="text-sm font-medium text-ink">
            {file ? file.name : "Choose a document"}
          </span>
          <span className="text-xs text-muted-foreground">
            {accepted} · up to {maxMb} MB
          </span>
          <input
            type="file"
            accept={accepted}
            className="sr-only"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </label>
      ) : (
        <TextareaInput
          label="Contract text"
          rows={8}
          value={pastedText}
          onChange={(event) => setPastedText(event.target.value)}
          placeholder="Paste the full contract text, keeping the clause headings."
          className="font-mono text-[13px]"
        />
      )}

      <TextInput
        label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Why this version was added"
      />

      <FormNotice error={addVersion.error} />

      <div className="flex gap-2">
        <ActionButton
          type="submit"
          variant="primary"
          loading={addVersion.isPending}
          disabled={mode === "file" ? !file : pastedText.trim().length < 200}
          icon={<Upload className="h-4 w-4" />}
        >
          Add version
        </ActionButton>
        <ActionButton type="button" variant="quiet" onClick={onDone}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}
