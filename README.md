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
npm test                # server-side test suite on SQLite (in memory, no network)
npm run test:postgres   # the same suite on Postgres (PGlite in-process, or TEST_DATABASE_URL)
```

Open the app and sign in. On first boot the application migrates its database and seeds a
demonstration organisation — **Northbeam Group**, 21 employees across 10 countries — by running its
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

**Requires a Node runtime** (Node 24 recommended; Node 22.13+ at minimum, for the built-in
`node:sqlite`; the data-copy script needs Node 24). Locally the database is a SQLite file, so there
is nothing to install. In production the data lives in Supabase (see *Storing data in production*).

### Building and running in production

The server needs a **long-running Node host** — a VM, a container, or a Node platform such as
Render, Railway, Fly.io or DigitalOcean App Platform. It cannot run on Cloudflare Workers or another
edge runtime: password hashing uses Node's `scrypt`, and the Postgres driver opens TCP sockets.

```bash
npm run build                      # emits .output/ (Nitro "node-server" preset)
node .output/server/index.mjs      # or: npm start
```

`vite.config.ts` pins the build to Nitro's `node-server` preset; the Lovable config wrapper would
otherwise default to a Cloudflare Workers bundle. Dependencies are bundled into `.output/server`, so
`.output/` is the whole deployable — copy it to the host and start it; no `npm install` is needed
there. The server listens on `PORT` (default `3000`) and `HOST` (default: all interfaces).

Environment variables come from the host, not from a `.env` file — the built server does not read
one. To use a file anyway: `node --env-file=.env .output/server/index.mjs`. A production deployment
sets `NODE_ENV=production`, `APP_SECRET`, a Postgres `DATABASE_URL` and the Supabase Storage
variables; with `NODE_ENV=production` the server refuses to serve requests while any of these is
missing.

Builds run inside Lovable are unaffected by this setting: Lovable pins its own publish target
(Cloudflare), which cannot run this server — deploy the `npm run build` output to a Node host instead.

### Configuration

Everything is optional; the defaults make the product run immediately.

| Variable            | Default                | Purpose                                                   |
| ------------------- | ---------------------- | --------------------------------------------------------- |
| `DATABASE_URL`      | `.data/kindred.db`     | `postgres://…` (production), a SQLite file path, `:memory:`, or `pglite://memory` |
| `DATABASE_MIGRATION_URL` | unset             | Direct Postgres connection used only for migrations        |
| `DATABASE_SSL_CA`   | unset                  | Supabase CA certificate, so the database server is verified |
| `SUPABASE_URL`      | unset                  | Turns on Supabase Storage for contract files                |
| `SUPABASE_SERVICE_ROLE_KEY` | unset          | Server-side key for Storage; never sent to the browser      |
| `DOCUMENT_BUCKET`   | `contracts`            | Private bucket for contract files                           |
| `APP_SECRET`        | development fallback   | Derives the document encryption key; **required** whenever the deployment is production-like (`NODE_ENV=production`, a Postgres `DATABASE_URL`, or `SUPABASE_URL` set) |
| `PORT` / `HOST`     | `3000` / all interfaces | Where the built server listens (`node .output/server/index.mjs`) |
| `MONITOR_TRIGGER_SECRET` | unset             | Turns on `POST /api/monitoring/run` for an external scheduler (see *Scheduled monitoring*) |
| `ANTHROPIC_API_KEY` | unset                  | Enables model-drafted clause revisions                     |
| `ANTHROPIC_MODEL`   | `claude-sonnet-5`      | Model used for analysis                                    |
| `EMAIL_WEBHOOK_URL` | unset                  | Hands queued mail to a real provider                       |
| `EMAIL_FROM`        | `compliance@kindred.example` | Sender, and the destination for site enquiries       |
| `MAX_UPLOAD_BYTES`  | `10485760`             | Upload size limit                                          |
| `SEED_DEMO_DATA`    | `true` locally, `false` when production-like | Seeds the sample organisation; a production-like deployment seeds only with an explicit `true`, and never shows the demo credentials |

Without `ANTHROPIC_API_KEY` the product still works end to end: drafts come from each jurisdiction's
own remediation rules instead of a model, and the interface says so. `.env.example` lists every
variable with Supabase-specific notes.

---

## The workflow it proves

```
regulatory source → published change → applicability → affected clause →
analysis → drafted revision → human review → approved → new version → audit
```

Every arrow is real code, and every step is inspectable in the interface.

1. **Monitoring** — `Run monitoring check` (or a scheduler, see *Scheduled monitoring*) really polls
   the registered sources, stores what is new, and records the run. The demo deliberately leaves the
   most recent German publication undiscovered, so the first check in a demo finds something
   genuinely new and opens three issues.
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
it up unchanged. Kindred ships packs for **Germany, Spain, the Netherlands, Ireland and France**
(the original demonstration packs, whose feed entries are illustrative samples) and for **India, the
United States and the United Kingdom** (verified provisions, described below). Countries an
organisation employs in but that are not yet monitored are shown as "Not assessed", never as quietly
compliant.

A rule may also declare `jurisdictions` (a country code for national, federal or central law, or ISO
3166-2 codes for state or nation law), a `verificationStatus` and `lastVerified` date,
`applicabilityConditions`, and findings of three kinds: `discrepancy`, `potential_issue` and
`needs_information`. A source declares its jurisdiction level, authority type, legal categories,
retrieval method, access notes and verification status, and may carry `baselines`: provisions already
in force, recorded from the official text.

France is deliberately modelled as `process_only`: pay transparency creates reporting and hiring
duties but no contract wording change, so Kindred tracks the effective date and raises no issues at
all. Not manufacturing work is as much a feature as finding it.

### The AI layer

The model is never handed "here is a workflow, do compliance". It receives a fixed role, one clause,
one regulation, the employee context that makes the regulation applicable, and the obligations quoted
from the source — then a schema whose every field maps to a column:

```json
{ "summary", "affected_clause", "compliance_issue", "explanation", "recommended_change",
  "proposed_clause", "assumptions", "legal_basis", "finding_assessment",
  "unresolved_questions", "confidence", "review_required" }
```

The prompt carries a `<legal_source>` block (provision, official URL, verification status, record
type and jurisdiction level) and the system's own finding with any missing information. The model is
told to cite nothing else and to put facts it was not given into `unresolved_questions`, which are
shown to the reviewer as "Unresolved:" assumptions.

Nothing is stored until it parses *and* passes semantic checks: a revision identical to the original,
an order of magnitude longer than it, or containing model boilerplate is rejected. So is any answer
that cites a section, article, regulation, CFR part or instrument year that does not appear in the
supplied evidence, or links to any URL other than the official source. Citing the Great Britain
statute for a Northern Ireland employee therefore fails validation. `review_required` is forced to
`true` regardless of what comes back. Issues marked `needs_information` cannot be drafted at all,
and neither can records that were only retrieved, not verified.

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

### Storing data in production

Production data lives in **Supabase**, in an EU region: Postgres for records and Supabase Storage for
contract files.

**The driver.** `src/server/db/driver.ts` exposes an asynchronous `Database` interface (`all`, `get`,
`run`, `transaction`). `DATABASE_URL` selects the backend: `postgres://…` uses a `pg` connection pool,
and a file path uses SQLite. SQL is written once: `?` placeholders are translated to `$n`, and the
few dialect differences are avoided by using statements both engines accept. Transactions are scoped
with `AsyncLocalStorage`, so every query inside one runs on its connection. (Moving from SQLite meant
making this interface async, which touched every database call in the server.)

**Setting it up.**

1. Create a Supabase project in an EU region.
2. Set `DATABASE_URL` to the pooled ("Transaction") connection string and, ideally,
   `DATABASE_MIGRATION_URL` to the direct one and `DATABASE_SSL_CA` to the project's CA certificate.
3. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `APP_SECRET` in the host's secret manager.
4. Start the app. It migrates the schema and creates the private `contracts` bucket.

In production, startup logs an error if `DATABASE_URL` is not Postgres or Storage is not configured.

**Security.**

- **Supabase's public API is closed.** Supabase serves every public-schema table through its REST
  API to anyone holding the anon key. On every start Kindred enables row-level security on every
  table with no policies, and revokes the `anon` and `authenticated` roles' grants. The app connects
  as the table owner, so it is unaffected. Tenant isolation stays in the server, as before.
- **Contract files are encrypted before upload.** They are encrypted with AES-256-GCM and a key
  derived from `APP_SECRET`, so the bucket only ever holds ciphertext. A public bucket is refused at
  startup.
- **Keep `APP_SECRET` safe.** Losing it makes stored contracts unreadable. Keep it in a secret
  manager, separate from database backups.

**Moving an existing installation.** Start the app against the new database once, then run:

```bash
DATABASE_URL=postgres://… SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=…   node scripts/copy-sqlite-to-postgres.ts .data/kindred.db
```

The script copies rows in foreign-key order. It moves contract files to the bucket as the same
ciphertext, so no decryption is needed and it doesn't need `APP_SECRET`. It is safe to re-run.

**Testing.** `npm run test:postgres` runs the full suite on PGlite (Postgres compiled to
WebAssembly, in-process). Set `TEST_DATABASE_URL` to run it against a real server, such as a
Supabase branch. `npx eslint -c eslint.promises.config.js src/server src/api tests scripts` checks
for un-awaited database calls.

---

## India, United States and United Kingdom

Employees in these countries are filed under an ISO 3166-2 subdivision: an Indian state or union
territory, a US state, or a UK nation. The server rejects a missing or mismatched subdivision. Rules
are scoped to the level they come from. A federal or central rule reaches every subdivision. A state
or nation rule reaches only employees recorded there, and never an employee whose location is
unknown.

### What is assessed

Only rules verified against the official text on 2026-10-12 are run against contracts.

| Rule | Level | Provision cited |
| --- | --- | --- |
| Statutory annual leave | GB national | WTR 1998 regs 13 and 13A; WTR (NI) 2016 regs 15 and 16 for Northern Ireland |
| Statutory minimum notice | GB national | ERA 1996 s.86; ER(NI)O 1996 Art. 118 for Northern Ireland |
| Overtime pay and exemption status | US federal | FLSA, 29 U.S.C. §207(a)(1); 29 CFR Part 541 |
| Noncompete agreements | US-CA only | Cal. Bus. & Prof. Code §§16600, 16600.1, 16600.5 |
| Gratuity | IN central | Code on Social Security, 2020, ss.53 and 56 and First Schedule |

Each rule's provision is stored as a "provision in force" record, marked verified, with its official
URL and verification date. Commencement dates are shown only where they were verified (California
SB 699 from 1 January 2024; the Indian Labour Codes from 21 November 2025). Other provisions show as
"In force" with no date, and are never treated as deadlines.

The FLSA rule can only conclude "information needed", because whether overtime is owed depends on an
exemption classification the system does not hold. The gratuity rule concludes "information needed"
unless ten or more employees are on record in India, because the First Schedule threshold applies to
the whole establishment.

### What is not assessed

Registered as coverage gaps, never evaluated, and listed on the monitoring page:

- **United Kingdom:** National Minimum Wage rates, Statutory Sick Pay, written particulars, family leave.
- **United States:** federal, state and local minimum wages; California daily overtime and paid sick
  leave; New York wage notices and noncompete rules; the Texas Payday Law; FLSA salary thresholds.
  New York and Texas employees are checked against federal rules only.
- **India:** state-notified minimum wages, working hours, leave, notice and retrenchment, PF and ESI,
  maternity benefit. All state-level topics are gaps.
- Local (city and county) ordinances anywhere.

### Sources and monitoring

Every source is an official one and carries its jurisdiction level, authority type, legal categories,
retrieval method, monitoring status, last success, last change, last verification and last error.

| Retrieval | Sources |
| --- | --- |
| Official API, checked automatically | Federal Register API (Wage and Hour Division, EEOC); eCFR versioner (Title 29); GOV.UK Content API (six employment guidance pages) |
| Manual review | legislation.gov.uk (blocks automated clients); California Legislative Information and DOL WHD (HTTP 403 to automated clients); Texas Workforce Commission (unreachable from the monitoring environment); EEOC, OSHA, Acas, HMRC, HSE, nidirect, California DIR, NY DOL; every Indian source (Ministry of Labour & Employment, India Code, e-Gazette, EPFO, ESIC, Karnataka, Maharashtra and Delhi labour departments) |

API sources are snapshotted. The first observation of a GOV.UK page or eCFR title records a snapshot
and raises nothing. A later check raises a change only when the version marker moves. Federal
Register documents older than 120 days are snapshotted but not raised. Everything an API returns is
stored as **retrieved, not analysed**: it is shown with its official link but opens no issue. A person
reads it and updates a rule if needed.

A failed check is recorded as a failure, with the error, on the source and in the run history. The
last successful check is left as it was. A manual source is shown as "Manual review — not checked
automatically" and is never given a "checked" time. Live connectors are never called while seeding or
in tests.

### Scheduled monitoring

Monitoring runs unattended when an external scheduler calls `POST /api/monitoring/run`. The app has no
timer of its own, so use whatever the host offers: cron, a platform's scheduled jobs, or a CI schedule.

1. Set `MONITOR_TRIGGER_SECRET` on the server. Use at least 32 characters; shorter values count as
   unset. Generate one with
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. While it is unset, the
   endpoint answers every request with `503` and does nothing.
2. Call the endpoint with the secret as a bearer token. Hourly is a good interval: sources are only
   checked when they are due, so a frequent schedule costs nothing extra.

```cron
# crontab: every hour, on the hour
0 * * * *  curl -fsS -X POST -H "Authorization: Bearer $MONITOR_TRIGGER_SECRET" https://kindred.example.com/api/monitoring/run
```

What one call (a *pass*) does:

- **Per organisation.** Each organisation with active employees in a monitored country gets its
  own run. The run is recorded in the run history as triggered by `scheduler` and linked to that
  organisation. An audit entry ("Ran scheduled monitoring check", by the compliance engine) is
  added to the organisation's audit trail. EU-level sources belong to no country of employment, so
  they get one shared run per pass.
- **Automated sources only.** Only sources with an automated connector are checked. Manual sources
  still need a person. The bundled sample feeds hold illustrative entries and are never run by the
  scheduler.
- **Only when due.** A source is checked once `check_interval_hours` have passed since its last
  check. Sources the registry gives no interval (the US and UK APIs) are checked daily. Sources are
  shared, so a source checked for one organisation is not checked again for the next one in the same
  pass. If nothing is due for an organisation, no run is recorded for it.
- **Failures stay contained.** A failed source is recorded on the source and in the run, exactly as
  in a manual run. If one organisation's run fails outright, the others still run.
- **The response** is JSON listing each run: `completed`, `nothing_due` or `failed`, with its
  counts.

Responses:

| Status | Meaning |
| --- | --- |
| `200` | The pass ran |
| `401` | Missing or wrong secret |
| `409` | A pass is already running |
| `429` | Rate limited; wait for the `Retry-After` header |
| `503` | `MONITOR_TRIGGER_SECRET` is not configured |

Rate limits:

- 10 calls a minute per client IP, counted before the secret is checked, so guessing is limited too.
- 12 authenticated passes an hour in total.

The secret is compared in constant time. The "Run monitoring check" button is unchanged: it still
needs a signed-in user with the `regulatory:run_monitor` permission.

### Known limitations

- Legal content was verified on one date. Nothing re-verifies it automatically; `lastVerified` is
  shown so staleness is visible.
- GOV.UK `public_updated_at` changes only on updates GOV.UK marks as major, so minor edits to a
  guidance page are not detected.
- Manual sources depend on a person checking them. The product records that they are manual; it does
  not do the checking.
- Rules read clause text with patterns. Unusual drafting can be missed, and a missed clause produces
  no issue rather than a false "compliant" (the status reads "No open issues").
- The working pattern (days per week) is read from the contract text. When it is not stated, the UK
  leave rule asks for it rather than assuming.
- The India headcount used for the gratuity threshold counts only employees recorded in Kindred, which may not be the whole establishment.

## European source registry

Germany, Spain, France, Ireland and the Netherlands each started with one bundled sample feed. Each
now also has its official sources, and the EU and every other supported European country have a
registry. Sources live in `src/server/compliance/jurisdictions/european-registries.ts` and
`european-union.ts`.

| Retrieval | Sources |
| --- | --- |
| Checked automatically | Gesetze im Internet (seven federal labour statutes, by official status line); Bundesgesetzblatt Part I RSS; BOE consolidated-legislation API (Estatuto de los Trabajadores, Ley 10/2021, LGSS); BOE Section I RSS; Dutch Wettenbank manifests (BW Book 7, Arbeidstijdenwet, minimum-wage act, Arbowet); EU Publications Office SPARQL (six employment directives and the GDPR, by CELEX number) |
| Manual review | BMAS; Spanish labour ministry and Social Security; Légifrance (403 to bots; the PISTE API needs credentials), the French labour ministry and Code du travail numérique; Irish Statute Book, Revised Acts, WRC, DETE, gov.ie (403 to bots); Dutch official gazettes, SZW, Rijksoverheid; European Commission DG EMPL |
| Sources only, no rules | Austria, Belgium, Czechia, Denmark, Finland, Italy, Poland, Portugal, Sweden: the legislation database and labour ministry or regulator for each. Official APIs that respond but are not integrated are recorded (RIS, Retsinformation, Finlex, Riksdagen, Sejm ELI). |

Rules that apply to every source:

- **Official domains only.** Every source URL must belong to a domain listed for its jurisdiction in
  `official-domains.ts`. A response redirected elsewhere fails the check.
- **Retrieved, not analysed.** Everything an API or feed returns is stored with its source, official
  identifier, instrument type and URL, and opens no issue. Where an existing rule names the
  instrument, the record carries `related_rule_key` for the reviewer. It never triggers an
  assessment.
- **EU instruments stay at EU level.** The EU is stored as a supranational jurisdiction. It is never
  a country of employment, and directives are never assessed against a contract.
- **Sources are not coverage.** A country with sources but no verified rules stays "not assessed".
- **Status comes from evidence.** `sourceStatus` is derived from what happened to the source:
  registered, verified, monitoring operational, temporarily unavailable, manual review, or requires
  manual verification. Registration alone never makes it operational.
- **One network retry.** A dropped connection is retried once. An HTTP error status is not retried.
  A failed check never moves the last successful check.

Limitations: automated checks run only when an external scheduler calls the endpoint (see *Scheduled
monitoring*), and only for automated sources; a manual source is checked by a person. Gazette feeds are
filtered by subject and title patterns and may miss or over-include items. The BOE feed shows only
the current day. German state, Spanish regional and French overseas rules, and collective agreements
everywhere, are not registered. Directive-to-national-law links exist only where a rule already
names them.

---

## Sample data

The demonstration organisation is flagged `is_demo` on the organisation and on every record it
creates, and the interface labels it. It contains a company across ten countries and 21 employees,
eight monitored jurisdictions, regulatory changes at every stage of the workflow, an approved revision
with its version history and audit trail, and one publication left undiscovered so a monitoring check
finds something new. The European feed entries are illustrative samples and are labelled as such.

Nine of the employees cover India, the United States and the United Kingdom. Their expected outcomes
are documented in `src/server/seed/expansion.ts` and asserted by `tests/seed.test.ts`:

| Employee | Location | Expected outcome |
| --- | --- | --- |
| Aarav Mehta | Karnataka | Information needed: gratuity excluded; applicability depends on headcount |
| Ananya Kapoor | Maharashtra | No issue: gratuity follows the Code |
| Rohan Verma | Delhi | No issue: no gratuity clause; state topics not assessed |
| Ethan Brooks | California | Discrepancy: post-employment noncompete; draft prepared |
| Olivia Bennett | New York | No issue: same noncompete clause, but the California rule does not reach New York |
| Noah Carter | Texas | Information needed: "not eligible for overtime" with no recorded exemption |
| Oliver Grant | England | Discrepancy: 20 days' leave including bank holidays; draft prepared |
| Amelia Foster | Scotland | No issue: 30 days including public holidays |
| George Wilson | Northern Ireland | Discrepancy: three days' notice, cited under ER(NI)O 1996 Art. 118 |

The seed is idempotent. Employees are keyed by `external_ref` and every step checks before it writes,
so a database seeded before this expansion gains the nine employees on its next boot and nothing else
changes.

To start empty instead, set `SEED_DEMO_DATA=false`, or delete `.data/` and restart.
