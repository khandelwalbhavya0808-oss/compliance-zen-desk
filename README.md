# Kindred

An employment-law compliance platform for companies that employ people across borders.

Kindred watches the legal sources for the countries you employ in, works out which contracts a
published change actually reaches, explains the gap, drafts the replacement wording, and puts it in
front of a named human before anything is signed. Nothing changes a live employment contract without
someone approving it.

---

## Running it

```bash
npm install     # or bun install
npm run dev
```

Open the app and sign in. On first boot the application migrates its database and seeds a
demonstration organisation — **Northbeam Group**, 12 employees across 7 countries — by running its
own code paths: contracts go through the document pipeline, regulatory changes arrive through the
monitor, issues come from the applicability engine, drafts from the AI layer and approvals through
the review workflow. The sign-in page lists the sample accounts and their password.

Sign in as different roles to see permissions change what the same screen offers:

| Account                    | Role     | Can do                                                     |
| -------------------------- | -------- | ---------------------------------------------------------- |
| `priya@northbeam.example`  | Owner    | Everything, including users and settings                    |
| `julia@northbeam.example`  | Legal    | Approve clause changes and publish new contract versions    |
| `anneke@northbeam.example` | HR       | Manage employees, upload contracts, request analysis        |
| `tomas@northbeam.example`  | Reviewer | Comment and send drafts back for edits                      |
| `marcus@northbeam.example` | Viewer   | Read-only                                                   |

**Requires a Node runtime** (Node 22+). The database is SQLite through Node's built-in `node:sqlite`,
so there is no external service to install — but the default Nitro build target is Cloudflare
Workers, which has neither `node:sqlite` nor Node's `scrypt`. Deploy to a Node target, or replace the
driver (see *Swapping the database* below).

### Configuration

Everything is optional; the defaults make the product run immediately.

| Variable            | Default                | Purpose                                                   |
| ------------------- | ---------------------- | --------------------------------------------------------- |
| `DATABASE_URL`      | `.data/kindred.db`     | SQLite file path, or `:memory:`                            |
| `APP_SECRET`        | development fallback   | Derives the document encryption key; **required** in production |
| `ANTHROPIC_API_KEY` | unset                  | Enables model-drafted clause revisions                     |
| `ANTHROPIC_MODEL`   | `claude-sonnet-5`      | Model used for analysis                                    |
| `EMAIL_WEBHOOK_URL` | unset                  | Hands queued mail to a real provider                       |
| `EMAIL_FROM`        | `compliance@kindred.example` | Sender, and the destination for site enquiries       |
| `MAX_UPLOAD_BYTES`  | `10485760`             | Upload size limit                                          |
| `SEED_DEMO_DATA`    | `true`                 | Set `false` to boot with an empty database                 |

Without `ANTHROPIC_API_KEY` the product still works end to end: drafts come from each jurisdiction's
own remediation rules instead of a model, and the interface says so.

---

## The workflow it proves

```
regulatory source → published change → applicability → affected clause →
analysis → drafted revision → human review → approved → new version → audit
```

Every arrow is real code, and every step is inspectable in the interface.

1. **Monitoring** — `Run monitoring check` really polls the registered sources, stores what is new,
   and records the run. The demo deliberately leaves the most recent German publication undiscovered,
   so the first check in a demo finds something genuinely new and opens three issues.
2. **Applicability** — being in the right country is not enough. The jurisdiction rule decides
   (a fixed-term contract under two years, a remote worker, a head-count threshold), and a clause that
   already satisfies the obligation produces no issue at all.
3. **Analysis** — a structured prompt over one clause and one regulation, validated before storage.
4. **Review** — a person approves, edits, sends back or rejects. Only an approval publishes a version.
5. **Audit** — every step, with actor, version transition and reason.

---

## Architecture

```
src/
  shared/            vocabulary, permissions and the wire contract — no server imports
  api/               server functions (rpc.ts = builders, guard.ts = server-side wrappers)
  server/
    core/            errors, response envelope, redacting logger, ids, rate limits, config
    db/              driver + migrations
    auth/            password hashing, sessions, request context, RBAC enforcement
    domain/          organisations, employees, contracts, issues, reviews, notifications, audit
    documents/       validate → store → extract → segment → classify → associate
    compliance/      jurisdiction rule packs, source connectors, monitor, applicability engine
    ai/              provider interface, prompts, output schema, orchestration
    notifications/   channels and the dispatcher
    seed/            the demonstration organisation
  lib/               client data layer (query options + hooks), formatting, diff
  components/        design system: panels, states, badges, actions
  routes/            marketing site + the workspace
```

The layers only depend downwards. `src/api` is the only place that knows about HTTP; `src/server`
knows nothing about React; `src/shared` knows nothing about either, which is what lets the interface
type against the same unions the database stores.

### The client/server boundary

Server functions are declared in `src/api/*`. The builders live in `rpc.ts` — the only module that
survives into the browser bundle — while everything that touches the database lives behind
`guard.ts`, which is imported solely from inside handler bodies. The compiler strips those bodies from
the client build, and their imports go with them. The build enforces it: importing `src/server/**`
from client code fails the build outright.

### Multi-tenancy and authorisation

Organisation ids come from the session, never from a request body. Every server function names the
permission it needs:

```ts
export const submitReviewFn = mutation.validator(schema).handler(async ({ data }) =>
  authorizedMutation("reviews.submit", "reviews:comment", (context) => submitReview(context, data)),
);
```

`RequirePermission` in the interface hides actions a role cannot take, but hiding is never the
control — the server checks again on every request. A row belonging to another organisation is
reported as *not found* rather than *forbidden*, so the error itself cannot confirm an id exists.

### Data model

Relational, with foreign keys enforced and tenant-scoped tables carrying `organization_id`:

`organizations`, `users`, `sessions`, `auth_tokens`, `countries`, `employment_entities`, `employees`,
`documents`, `document_blobs`, `contracts`, `contract_versions`, `contract_sections`,
`regulatory_sources`, `regulatory_changes`, `monitoring_runs`, `compliance_issues`, `ai_drafts`,
`reviews`, `notifications`, `notification_preferences`, `email_outbox`, `audit_logs`,
`demo_requests`.

Two things are computed rather than stored, so they cannot drift: a contract's compliance status is
derived from its open issues, and a regulatory change's status is derived per organisation from how
far that organisation has got with the contracts it affects. The same gazette entry reads differently
for two customers.

### Document pipeline

An upload runs six steps, and either all commit or none do:

1. **Validate** on content, not the filename — magic bytes decide what the file actually is.
2. **Store** encrypted with AES-256-GCM under an opaque key; retrieval requires the caller's
   organisation and is written to the audit log.
3. **Extract** text. DOCX is read properly from its ZIP container; PDF extraction is best-effort over
   content streams and *says so* when it cannot read enough, rather than storing half a contract and
   pretending the analysis is complete. A paste-the-text path covers scanned documents.
4. **Segment and classify** — European contracts are structured but not standardised, so the splitter
   recognises `§ 4 Arbeitszeit`, `Article 3 — Probationary Period` and `12. Sick Leave` alike, then a
   weighted vocabulary in five languages assigns each clause a category.
5. **Persist** the version and its sections.
6. **Associate** employee → country → entity → applicable regulations, and assess immediately, so a
   contract uploaded after a change is caught without waiting for the next source check.

### Adding a jurisdiction

A country is one file. It declares its trusted sources and its rules; each rule owns three decisions
and nothing else:

```ts
appliesTo(context)              // is this regulation relevant to this contract at all?
evaluate(clause, context)       // does the current wording actually fall short?
remediate(clause, context, finding)  // what wording would satisfy it, on what assumptions?
```

Register the pack and the monitor, the applicability engine, the AI layer and the interface all pick
it up unchanged. The MVP ships **Germany, Spain, the Netherlands, Ireland and France** — five
jurisdictions covered properly rather than a claim of global coverage. Countries an organisation
employs in but that are not yet monitored are shown as exactly that, never as quietly compliant.

France is deliberately modelled as `process_only`: pay transparency creates reporting and hiring
duties but no contract wording change, so Kindred tracks the effective date and raises no issues at
all. Not manufacturing work is as much a feature as finding it.

### The AI layer

The model is never handed "here is a workflow, do compliance". It receives a fixed role, one clause,
one regulation, the employee context that makes the regulation applicable, and the obligations quoted
from the source — then a schema whose every field maps to a column:

```json
{ "summary", "affected_clause", "compliance_issue", "explanation", "recommended_change",
  "proposed_clause", "assumptions", "confidence", "review_required" }
```

Nothing is stored until it parses *and* passes semantic checks: a revision identical to the original,
an order of magnitude longer than it, or containing model boilerplate is rejected. `review_required`
is forced to `true` regardless of what comes back.

Two providers implement the same interface. `anthropic` calls the Messages API; `rule-pack` uses the
jurisdiction's own `remediate`, which was written against the regulation by whoever authored the pack
— the more conservative answer, not a placeholder. A model failure falls back to it, and the reviewer
sees which produced the wording in front of them.

Every drafted artefact carries **"AI-generated draft — requires human/legal review"**, with the
provider and model beside it. Nothing in the product presents model output as legal advice or as
confirmation of compliance.

### Review workflow

```
detected → analyzing → draft_generated → in_review → approved | rejected | dismissed
```

`submitReview` is the only code path that moves `contracts.current_version_id` for a regulatory
revision, and it requires `reviews:approve`. One approval produces, atomically: a review record, a new
version through the normal document pipeline, a closed issue, an audit entry carrying the version
transition and the reason, and a notification. Previous versions are never mutated — history is
append-only and every earlier version stays retrievable. A reviewer's edits to the drafted wording win
over the draft and are recorded against their name.

### Notifications

Six event types across two channels. The dispatcher decides *who* should hear about an event from a
role-based routing table, checks each recipient's preferences, then fans out. Email is persisted to an
outbox before delivery is attempted, so a failure is visible and replayable rather than lost — a
compliance team needs to prove a notice went out, not trust that it did. Adding Slack or a webhook
means implementing `NotificationChannel`; no caller changes.

### Security

- Sessions are rows, not self-contained cookies: the browser holds an opaque random token, the
  database holds its SHA-256 and expiry, so a session can actually be revoked.
- Passwords use scrypt with per-password salts and stored parameters.
- Sign-in does the same work for an unknown address as for a wrong password, so the endpoint cannot
  enumerate who works at a customer. Magic-link requests succeed silently for unknown addresses.
- Documents are encrypted at rest; every download is audited.
- Rate limits on sign-in, magic links, sign-up, uploads, analysis runs, monitoring and writes.
- The logger scrubs known-sensitive keys and truncates long values, so contract wording, clause text
  and personal data never reach the log stream.
- Audit entries carry ids and reasons — never contract text.
- CSRF middleware guards every mutation; validation is Zod-schema-first on the server.

### Swapping the database

`src/server/db/driver.ts` exposes a `Database` interface — `all`, `get`, `run`, `transaction`. SQLite
is today's implementation because it means no external service to install. Moving to Postgres or D1
means another implementation of that interface; the domain layer does not change.

---

## Sample data

The demonstration organisation is flagged `is_demo` on the organisation and on every record it
creates, and the interface labels it. It contains a company across seven countries, twelve employees
and contracts, five monitored jurisdictions, regulatory changes at every stage of the workflow, an
approved revision with its version history and audit trail, and one publication left undiscovered so a
monitoring check finds something real.

To start empty instead, set `SEED_DEMO_DATA=false`, or delete `.data/` and restart.
