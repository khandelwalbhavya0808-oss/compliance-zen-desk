import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { CheckCircle2, FileUp, Upload } from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "@/components/app-shell";
import { ActionButton, SelectInput, TextInput, TextareaInput } from "@/components/actions";
import { AsyncSection, EmptyState, FormNotice, Panel, PanelBody } from "@/components/panels";
import { InlineNote } from "@/components/status";
import {
  ApiRequestError,
  useUncontractedEmployees,
  uncontractedEmployeesQueryOptions,
  useUploadConstraints,
  uploadConstraintsQueryOptions,
  useUploadContract,
} from "@/lib/api";
import { CLAUSE_CATEGORY_LABELS, type ClauseCategory } from "@/shared/types";
import { can } from "@/shared/permissions";
import { humanize } from "@/lib/format";

export const Route = createFileRoute("/app/contracts/upload")({
  /**
   * Uploading is not a read-only action, so a role without the permission is
   * sent back rather than shown a form it cannot submit. The server function
   * checks the same permission again on the request itself.
   */
  validateSearch: (search: Record<string, unknown>): { employeeId?: string } =>
    typeof search["employeeId"] === "string" && search["employeeId"].length <= 60
      ? { employeeId: search["employeeId"] }
      : {},
  beforeLoad: ({ context }) => {
    if (!can(context.session.user.role, "contracts:upload")) {
      throw redirect({ to: "/app/contracts" });
    }
  },
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(uncontractedEmployeesQueryOptions()),
      context.queryClient.ensureQueryData(uploadConstraintsQueryOptions()),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Upload a contract — Kindred" },
      {
        name: "description",
        content: "Upload an employment contract for extraction and compliance checking.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UploadContract,
});

interface UploadResult {
  contractId: string;
  versionLabel: string;
  sections: Array<{ id: string; category: string; heading: string; confidence: number }>;
  characters: number;
  extractionMethod: string;
  extractionConfidence: number;
  issuesCreated: number;
}

function UploadContract() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const employees = useUncontractedEmployees();
  const constraints = useUploadConstraints();
  const upload = useUploadContract();

  // Coming from an employee's page preselects them, if they can take a contract.
  const preset = employees.data?.find((option) => option.id === search.employeeId);
  const [employeeId, setEmployeeId] = useState(preset?.id ?? "");
  const [title, setTitle] = useState(preset ? `Employment contract — ${preset.name}` : "");
  const [contractType, setContractType] = useState("Permanent — Full time");
  const [weeklyHours, setWeeklyHours] = useState("40");
  const [termMonths, setTermMonths] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState("");
  const [mode, setMode] = useState<"file" | "text">("file");
  const [result, setResult] = useState<UploadResult | null>(null);

  const fieldErrors = upload.error instanceof ApiRequestError ? upload.error.fieldErrors() : {};
  const accepted = constraints.data?.acceptedExtensions.join(", ") ?? ".pdf, .docx, .txt, .md";
  const maxMb = constraints.data ? Math.round(constraints.data.maxBytes / (1024 * 1024)) : 10;

  function submit(event: FormEvent) {
    event.preventDefault();

    const form = new FormData();
    form.set("employeeId", employeeId);
    form.set("title", title);
    form.set("contractType", contractType);
    if (weeklyHours) form.set("weeklyHours", weeklyHours);
    if (termMonths) form.set("termMonths", termMonths);
    form.set("note", "Initial contract");
    if (mode === "file" && file) form.set("file", file);
    if (mode === "text" && pastedText.trim()) form.set("text", pastedText);

    upload.mutate(form, {
      onSuccess: (payload) => {
        setResult(payload as UploadResult);
        toast.success(`Contract stored as ${(payload as UploadResult).versionLabel}`, {
          description:
            (payload as UploadResult).issuesCreated > 0
              ? `${(payload as UploadResult).issuesCreated} compliance issue${(payload as UploadResult).issuesCreated === 1 ? "" : "s"} opened against existing regulations.`
              : "No open regulation affects this contract.",
        });
      },
      onError: (error) => toast.error(error.message),
    });
  }

  if (result) {
    return (
      <>
        <PageHeader
          eyebrow="Upload complete"
          title="Contract processed"
          description="The document was validated, stored encrypted, read, segmented into clauses, and checked against every regulation already known for the employee's country."
          back={{ to: "/app/contracts", label: "All contracts" }}
        />

        <div className="grid gap-6 px-5 py-8 sm:px-8 lg:grid-cols-[1fr_20rem]">
          <Panel title="What the pipeline did">
            <ul className="divide-y divide-border">
              <Step
                label="File validated"
                detail="Type, size and content signature checked before anything was stored."
              />
              <Step
                label="Stored securely"
                detail="The original was encrypted at rest and scoped to your organisation."
              />
              <Step
                label="Text extracted"
                detail={`${result.characters.toLocaleString()} characters read via ${humanize(result.extractionMethod)} (confidence ${Math.round(result.extractionConfidence * 100)}%).`}
              />
              <Step
                label="Clauses identified"
                detail={`${result.sections.length} clauses segmented and classified.`}
              />
              <Step
                label="Regulations applied"
                detail={
                  result.issuesCreated > 0
                    ? `${result.issuesCreated} compliance issue${result.issuesCreated === 1 ? "" : "s"} opened for review.`
                    : "No regulation currently in force requires a change to this contract."
                }
              />
            </ul>

            <PanelBody className="border-t border-border">
              <p className="label-caps">Clauses found</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {result.sections.map((section) => (
                  <span
                    key={section.id}
                    className="rounded-sm border border-border bg-secondary px-2 py-1 text-xs text-espresso"
                    title={section.heading}
                  >
                    {CLAUSE_CATEGORY_LABELS[section.category as ClauseCategory] ??
                      humanize(section.category)}
                  </span>
                ))}
              </div>
            </PanelBody>

            <div className="flex flex-wrap gap-2 border-t border-border px-5 py-4">
              <ActionButton
                variant="primary"
                onClick={() =>
                  void navigate({
                    to: "/app/contracts/$contractId",
                    params: { contractId: result.contractId },
                  })
                }
              >
                Open the contract
              </ActionButton>
              {result.issuesCreated > 0 && (
                <ActionButton
                  variant="secondary"
                  onClick={() => void navigate({ to: "/app/issues" })}
                >
                  Review the issues raised
                </ActionButton>
              )}
              <ActionButton variant="quiet" onClick={() => setResult(null)}>
                Upload another
              </ActionButton>
            </div>
          </Panel>
          <UploadGuide />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Document library"
        title="Upload a contract"
        description="The contract's jurisdiction comes from the employee record, so the right regulations apply automatically."
        back={{ to: "/app/contracts", label: "All contracts" }}
      />

      <div className="grid gap-6 px-5 py-8 sm:px-8 lg:grid-cols-[1fr_20rem]">
        <AsyncSection
          query={employees}
          isEmpty={(data) => data.length === 0}
          empty={
            <Panel>
              <EmptyState
                title="Every employee already has a contract"
                description="Add an employee first, or upload a new version on an existing contract."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Link
                      to="/app/employees"
                      className="rounded-md bg-espresso px-4 py-2 text-sm font-medium text-primary-foreground"
                    >
                      Go to employees
                    </Link>
                    <Link
                      to="/app/contracts"
                      className="rounded-md border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                    >
                      Open an existing contract
                    </Link>
                  </div>
                }
              />
            </Panel>
          }
        >
          {(options) => (
            <form onSubmit={submit}>
              <Panel title="Contract details">
                <PanelBody className="space-y-4">
                  <SelectInput
                    label="Employee"
                    required
                    value={employeeId}
                    onChange={(event) => {
                      const value = event.target.value;
                      setEmployeeId(value);
                      const person = options.find((option) => option.id === value);
                      if (person && !title) setTitle(`Employment contract — ${person.name}`);
                    }}
                    {...(fieldErrors["employeeId"] ? { error: fieldErrors["employeeId"] } : {})}
                  >
                    <option value="">Select an employee…</option>
                    {options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.name} — {option.job_title} ({option.country_code})
                      </option>
                    ))}
                  </SelectInput>

                  <TextInput
                    label="Contract title"
                    required
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Employment contract — name"
                    {...(fieldErrors["title"] ? { error: fieldErrors["title"] } : {})}
                  />

                  <div className="grid gap-4 sm:grid-cols-3">
                    <TextInput
                      label="Contract type"
                      required
                      value={contractType}
                      onChange={(event) => setContractType(event.target.value)}
                      {...(fieldErrors["contractType"]
                        ? { error: fieldErrors["contractType"] }
                        : {})}
                    />
                    <TextInput
                      label="Weekly hours"
                      type="number"
                      min={1}
                      max={80}
                      value={weeklyHours}
                      onChange={(event) => setWeeklyHours(event.target.value)}
                      hint="Used by working-time rules"
                    />
                    <TextInput
                      label="Fixed term (months)"
                      type="number"
                      min={1}
                      max={120}
                      value={termMonths}
                      onChange={(event) => setTermMonths(event.target.value)}
                      hint="Leave blank if permanent"
                    />
                  </div>
                </PanelBody>
              </Panel>

              <Panel title="The document" className="mt-6">
                <PanelBody className="space-y-4">
                  <div className="flex gap-1 rounded-md border border-border bg-secondary p-1">
                    {(["file", "text"] as const).map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setMode(option)}
                        className={
                          "flex-1 rounded-[4px] px-3 py-1.5 text-sm transition-colors " +
                          (mode === option
                            ? "bg-card font-medium text-ink shadow-sm"
                            : "text-muted-foreground")
                        }
                      >
                        {option === "file" ? "Upload a file" : "Paste the text"}
                      </button>
                    ))}
                  </div>

                  {mode === "file" ? (
                    <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-secondary/40 px-6 py-10 text-center transition-colors hover:border-terracotta">
                      <FileUp className="h-5 w-5 text-muted-foreground" />
                      <span className="text-sm font-medium text-ink">
                        {file ? file.name : "Choose a contract file"}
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
                      rows={12}
                      value={pastedText}
                      onChange={(event) => setPastedText(event.target.value)}
                      placeholder="Paste the full contract text, keeping the clause headings."
                      hint="Use this for scanned PDFs Kindred cannot read. Clause headings are what the compliance engine matches on."
                      className="font-mono text-[13px]"
                    />
                  )}

                  <InlineNote>
                    The file is read on the server. Its contents are never written to logs and never
                    reach another organisation.
                  </InlineNote>

                  <FormNotice error={upload.error} />

                  <ActionButton
                    type="submit"
                    variant="primary"
                    loading={upload.isPending}
                    disabled={
                      !employeeId || (mode === "file" ? !file : pastedText.trim().length < 200)
                    }
                    icon={<Upload className="h-4 w-4" />}
                  >
                    Upload and analyse
                  </ActionButton>
                </PanelBody>
              </Panel>
            </form>
          )}
        </AsyncSection>
        <UploadGuide />
      </div>
    </>
  );
}

function Step({ label, detail }: { label: string; detail: string }) {
  return (
    <li className="flex gap-3 px-5 py-3.5">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </span>
    </li>
  );
}

/** Sidebar guidance, in the same main-plus-sidebar layout as the other pages. */
function UploadGuide() {
  return (
    <aside className="space-y-6">
      <Panel title="What happens next">
        <ol className="divide-y divide-border">
          {[
            [
              "Stored encrypted",
              "The original is kept, encrypted and visible only to your organisation.",
            ],
            ["Read and split into clauses", "Text is extracted and each clause is classified."],
            [
              "Checked against the law",
              "Every rule in force for the employee's country and state is applied.",
            ],
            ["Issues go to review", "Anything that needs a change appears in the review queue."],
          ].map(([label, detail], index) => (
            <li key={label} className="flex gap-3 px-5 py-3.5">
              <span className="font-mono text-xs font-semibold text-terracotta">{index + 1}</span>
              <span>
                <span className="block text-sm font-medium text-ink">{label}</span>
                <span className="block text-xs leading-relaxed text-muted-foreground">
                  {detail}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </Panel>

      <Panel title="Scanned PDF?">
        <PanelBody>
          <InlineNote>
            A scanned or image-only PDF has no text to read. Upload the .docx instead, or choose
            "Paste the text".
          </InlineNote>
        </PanelBody>
      </Panel>
    </aside>
  );
}
