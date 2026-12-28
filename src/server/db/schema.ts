/**
 * Relational schema.
 *
 * Statements are applied in order and recorded in `schema_migrations`, so adding
 * a jurisdiction column or a new workflow table later is an append, never an
 * edit. Foreign keys are enforced by the driver; every tenant-scoped table
 * carries `organization_id` so isolation can be asserted in one place.
 */

export interface Migration {
  id: string;
  statements: string[];
}

export const MIGRATIONS: Migration[] = [
  {
    id: "0001_initial",
    statements: [
      `CREATE TABLE organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        headquarters TEXT,
        plan TEXT NOT NULL DEFAULT 'trial',
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,

      `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        password_hash TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        last_active_at TEXT,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX users_email_unique ON users(email)`,
      `CREATE INDEX users_org_idx ON users(organization_id)`,

      `CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked_at TEXT,
        user_agent TEXT,
        ip_hash TEXT
      )`,
      `CREATE INDEX sessions_user_idx ON sessions(user_id)`,

      `CREATE TABLE auth_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      )`,

      `CREATE TABLE countries (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        monitoring_enabled INTEGER NOT NULL DEFAULT 0,
        rule_pack_version TEXT,
        created_at TEXT NOT NULL
      )`,

      `CREATE TABLE employment_entities (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        country_code TEXT NOT NULL REFERENCES countries(code),
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX entities_org_idx ON employment_entities(organization_id)`,

      `CREATE TABLE employees (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        entity_id TEXT REFERENCES employment_entities(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        job_title TEXT NOT NULL,
        country_code TEXT NOT NULL REFERENCES countries(code),
        employment_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        start_date TEXT,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX employees_org_idx ON employees(organization_id)`,
      `CREATE INDEX employees_country_idx ON employees(organization_id, country_code)`,

      `CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        encryption TEXT NOT NULL DEFAULT 'aes-256-gcm',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX documents_org_idx ON documents(organization_id)`,

      `CREATE TABLE document_blobs (
        storage_key TEXT PRIMARY KEY,
        iv BLOB NOT NULL,
        data BLOB NOT NULL
      )`,

      `CREATE TABLE contracts (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        entity_id TEXT REFERENCES employment_entities(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        country_code TEXT NOT NULL REFERENCES countries(code),
        contract_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        current_version_id TEXT,
        governing_law TEXT,
        weekly_hours REAL,
        term_months INTEGER,
        uploaded_at TEXT NOT NULL,
        last_reviewed_at TEXT,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE INDEX contracts_org_idx ON contracts(organization_id)`,
      `CREATE INDEX contracts_employee_idx ON contracts(employee_id)`,
      `CREATE INDEX contracts_country_idx ON contracts(organization_id, country_code)`,

      `CREATE TABLE contract_versions (
        id TEXT PRIMARY KEY,
        contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        version_number INTEGER NOT NULL,
        label TEXT NOT NULL,
        document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
        extracted_text TEXT NOT NULL,
        note TEXT,
        origin TEXT NOT NULL DEFAULT 'upload',
        source_issue_id TEXT,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX contract_versions_number ON contract_versions(contract_id, version_number)`,

      `CREATE TABLE contract_sections (
        id TEXT PRIMARY KEY,
        contract_version_id TEXT NOT NULL REFERENCES contract_versions(id) ON DELETE CASCADE,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        heading TEXT NOT NULL,
        body TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        char_start INTEGER NOT NULL,
        char_end INTEGER NOT NULL,
        confidence REAL NOT NULL
      )`,
      `CREATE INDEX sections_version_idx ON contract_sections(contract_version_id)`,
      `CREATE INDEX sections_category_idx ON contract_sections(organization_id, category)`,

      `CREATE TABLE regulatory_sources (
        id TEXT PRIMARY KEY,
        country_code TEXT NOT NULL REFERENCES countries(code),
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        source_type TEXT NOT NULL,
        connector TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_checked_at TEXT,
        last_status TEXT,
        created_at TEXT NOT NULL
      )`,

      `CREATE TABLE regulatory_changes (
        id TEXT PRIMARY KEY,
        country_code TEXT NOT NULL REFERENCES countries(code),
        source_id TEXT NOT NULL REFERENCES regulatory_sources(id) ON DELETE CASCADE,
        external_id TEXT NOT NULL,
        rule_key TEXT,
        topic TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        source_reference TEXT NOT NULL,
        publication_date TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'detected',
        requirements TEXT NOT NULL DEFAULT '[]',
        detected_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX regulatory_changes_external ON regulatory_changes(source_id, external_id)`,
      `CREATE INDEX regulatory_changes_country_idx ON regulatory_changes(country_code)`,

      `CREATE TABLE monitoring_runs (
        id TEXT PRIMARY KEY,
        source_id TEXT REFERENCES regulatory_sources(id) ON DELETE SET NULL,
        triggered_by TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        changes_found INTEGER NOT NULL DEFAULT 0,
        issues_created INTEGER NOT NULL DEFAULT 0,
        error TEXT
      )`,

      `CREATE TABLE compliance_issues (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        regulatory_change_id TEXT NOT NULL REFERENCES regulatory_changes(id) ON DELETE CASCADE,
        contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
        contract_version_id TEXT NOT NULL REFERENCES contract_versions(id) ON DELETE CASCADE,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        section_id TEXT REFERENCES contract_sections(id) ON DELETE SET NULL,
        clause_category TEXT NOT NULL,
        affected_clause TEXT NOT NULL,
        explanation TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'detected',
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE UNIQUE INDEX issues_unique ON compliance_issues(organization_id, regulatory_change_id, contract_id)`,
      `CREATE INDEX issues_org_status_idx ON compliance_issues(organization_id, status)`,
      `CREATE INDEX issues_contract_idx ON compliance_issues(contract_id)`,

      `CREATE TABLE ai_drafts (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        compliance_issue_id TEXT NOT NULL REFERENCES compliance_issues(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        compliance_issue TEXT NOT NULL,
        explanation TEXT NOT NULL,
        recommended_change TEXT NOT NULL,
        original_text TEXT NOT NULL,
        suggested_text TEXT NOT NULL,
        assumptions TEXT NOT NULL DEFAULT '[]',
        reasoning TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        confidence REAL NOT NULL,
        review_required INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending_review',
        prompt_version TEXT NOT NULL,
        latency_ms INTEGER,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        superseded_at TEXT
      )`,
      `CREATE INDEX drafts_issue_idx ON ai_drafts(compliance_issue_id)`,

      `CREATE TABLE reviews (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        issue_id TEXT NOT NULL REFERENCES compliance_issues(id) ON DELETE CASCADE,
        ai_draft_id TEXT REFERENCES ai_drafts(id) ON DELETE SET NULL,
        reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        decision TEXT NOT NULL,
        comment TEXT,
        approved_text TEXT,
        resulting_version_id TEXT REFERENCES contract_versions(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX reviews_issue_idx ON reviews(issue_id)`,

      `CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        entity_type TEXT,
        entity_id TEXT,
        severity TEXT NOT NULL DEFAULT 'info',
        read_at TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX notifications_user_idx ON notifications(organization_id, user_id, read_at)`,

      `CREATE TABLE notification_preferences (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        email_enabled INTEGER NOT NULL DEFAULT 1,
        in_app_enabled INTEGER NOT NULL DEFAULT 1
      )`,
      `CREATE UNIQUE INDEX notification_prefs_unique ON notification_preferences(user_id, type)`,

      `CREATE TABLE email_outbox (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        notification_id TEXT REFERENCES notifications(id) ON DELETE SET NULL,
        to_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        provider TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT
      )`,
      `CREATE INDEX outbox_org_idx ON email_outbox(organization_id, status)`,

      `CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        actor_label TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        from_version TEXT,
        to_version TEXT,
        reason TEXT,
        ip_hash TEXT,
        timestamp TEXT NOT NULL
      )`,
      `CREATE INDEX audit_org_idx ON audit_logs(organization_id, timestamp)`,
      `CREATE INDEX audit_entity_idx ON audit_logs(organization_id, entity_type, entity_id)`,
    ],
  },
  {
    id: "0002_demo_requests",
    statements: [
      // Enquiries from the public site. Deliberately outside the tenant tables:
      // there is no organisation behind them yet.
      `CREATE TABLE demo_requests (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        company TEXT NOT NULL,
        countries TEXT,
        status TEXT NOT NULL DEFAULT 'received',
        notified INTEGER NOT NULL DEFAULT 0,
        ip_hash TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX demo_requests_created_idx ON demo_requests(created_at)`,
    ],
  },
  {
    // India, United States and United Kingdom. Additive only: new nullable or
    // defaulted columns and new tables. Existing rows keep their meaning — the
    // original demonstration feed entries default to "illustrative", which is
    // what they are.
    id: "0003_multi_jurisdiction",
    statements: [
      // Where in a federal or devolved country someone works (ISO 3166-2).
      `ALTER TABLE employees ADD COLUMN subdivision_code TEXT`,
      // Stable key for records created by an idempotent seed or an HRIS import.
      `ALTER TABLE employees ADD COLUMN external_ref TEXT`,
      `CREATE UNIQUE INDEX employees_external_ref ON employees(organization_id, external_ref)
         WHERE external_ref IS NOT NULL`,

      `ALTER TABLE regulatory_sources ADD COLUMN source_key TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN jurisdiction_level TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN subdivision_code TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN authority_type TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN legal_categories TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE regulatory_sources ADD COLUMN retrieval_method TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN monitoring_status TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN access_notes TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN last_success_at TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN last_change_at TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN last_verified_at TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN verification_status TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN last_error TEXT`,
      `ALTER TABLE regulatory_sources ADD COLUMN config TEXT NOT NULL DEFAULT '{}'`,

      `ALTER TABLE regulatory_changes ADD COLUMN change_kind TEXT NOT NULL DEFAULT 'update'`,
      `ALTER TABLE regulatory_changes ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'illustrative'`,
      `ALTER TABLE regulatory_changes ADD COLUMN jurisdiction_level TEXT`,
      // JSON array of ISO 3166-2 codes; NULL means the whole country.
      `ALTER TABLE regulatory_changes ADD COLUMN subdivision_scope TEXT`,
      `ALTER TABLE regulatory_changes ADD COLUMN provision TEXT`,
      `ALTER TABLE regulatory_changes ADD COLUMN source_url TEXT`,
      `ALTER TABLE regulatory_changes ADD COLUMN effective_date_known INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE regulatory_changes ADD COLUMN verified_at TEXT`,

      `ALTER TABLE compliance_issues ADD COLUMN finding_type TEXT NOT NULL DEFAULT 'discrepancy'`,
      `ALTER TABLE compliance_issues ADD COLUMN missing_information TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE compliance_issues ADD COLUMN jurisdiction_code TEXT`,
      `ALTER TABLE compliance_issues ADD COLUMN legal_citation TEXT`,

      `ALTER TABLE ai_drafts ADD COLUMN legal_citation TEXT`,

      `ALTER TABLE monitoring_runs ADD COLUMN sources_failed INTEGER NOT NULL DEFAULT 0`,

      // One row per source per run, so a failed or manual-only check is
      // recorded as exactly that rather than disappearing into a run total.
      `CREATE TABLE source_checks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES monitoring_runs(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES regulatory_sources(id) ON DELETE CASCADE,
        checked_at TEXT NOT NULL,
        outcome TEXT NOT NULL,
        entries_found INTEGER NOT NULL DEFAULT 0,
        changes_recorded INTEGER NOT NULL DEFAULT 0,
        error TEXT
      )`,
      `CREATE INDEX source_checks_source_idx ON source_checks(source_id, checked_at)`,

      // Snapshot of each document an API source exposes (a GOV.UK guide's
      // public_updated_at, an eCFR title's latest amendment date), so a later
      // check can tell "changed" from "unchanged" from evidence, not assumption.
      `CREATE TABLE source_documents (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES regulatory_sources(id) ON DELETE CASCADE,
        document_key TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        version_marker TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        last_changed_at TEXT
      )`,
      `CREATE UNIQUE INDEX source_documents_key ON source_documents(source_id, document_key)`,
    ],
  },
  {
    // European source registry expansion. Additive only.
    id: "0004_source_registry",
    statements: [
      // The EU is a jurisdiction that publishes law, not a country anyone is
      // employed in; the flag keeps it out of the employee country list.
      `ALTER TABLE countries ADD COLUMN is_supranational INTEGER NOT NULL DEFAULT 0`,

      `ALTER TABLE regulatory_sources ADD COLUMN language TEXT`,
      // Intended interval between automated checks. Informational until a
      // scheduler runs checks; manual sources leave it NULL.
      `ALTER TABLE regulatory_sources ADD COLUMN check_interval_hours INTEGER`,
      // One record per registry key: re-running the bootstrap can never
      // duplicate a source, and a source can be renamed without losing its id.
      `CREATE UNIQUE INDEX regulatory_sources_key ON regulatory_sources(source_key)
         WHERE source_key IS NOT NULL`,

      `ALTER TABLE regulatory_changes ADD COLUMN instrument_type TEXT`,
      // CELEX number, BOE-A identifier, BWBR identifier, ELI, FR citation …
      `ALTER TABLE regulatory_changes ADD COLUMN official_identifier TEXT`,
      // A rule the record concerns, established from the record itself. Unlike
      // rule_key it never triggers an assessment: retrieved material informs a
      // reviewer, it does not open issues.
      `ALTER TABLE regulatory_changes ADD COLUMN related_rule_key TEXT`,

      `ALTER TABLE source_documents ADD COLUMN instrument_type TEXT`,
      `ALTER TABLE source_documents ADD COLUMN related_rule_key TEXT`,
      // Document metadata as published (dates, official status line, version),
      // kept so a finding can be traced to exactly what the source said.
      `ALTER TABLE source_documents ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'`,
    ],
  },
  {
    // Leavers. Additive: an employee who leaves keeps their record and history.
    id: "0005_employee_leaving",
    statements: [
      // The date employment ended, as entered by the user.
      `ALTER TABLE employees ADD COLUMN left_on TEXT`,
      // When the leave was recorded. Issues closed by it carry the same
      // timestamp, so a reinstatement reopens exactly those and no others.
      `ALTER TABLE employees ADD COLUMN left_recorded_at TEXT`,
    ],
  },
  {
    // Scheduled monitoring. Additive only.
    id: "0006_scheduled_monitoring",
    statements: [
      // The organisation a scheduled run was made for. NULL for runs started
      // by a user and for the shared run over EU-level sources.
      `ALTER TABLE monitoring_runs ADD COLUMN organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE`,
      `CREATE INDEX monitoring_runs_org_idx ON monitoring_runs(organization_id, started_at)`,
    ],
  },
];
