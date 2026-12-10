export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL UNIQUE,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS aliases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        vendor TEXT NOT NULL,
        vendor_slug TEXT NOT NULL,
        address TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL CHECK (mode IN ('plus', 'domain')),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
        purpose TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_aliases_project_status ON aliases(project_id, status);
      CREATE INDEX IF NOT EXISTS idx_aliases_address ON aliases(address);

      CREATE TABLE IF NOT EXISTS policies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        monthly_cap_cents INTEGER,
        auto_approve_under_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        require_approval_for_trials INTEGER NOT NULL DEFAULT 1,
        approval_ttl_minutes INTEGER NOT NULL DEFAULT 60,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ref_code TEXT NOT NULL UNIQUE,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        vendor TEXT NOT NULL,
        description TEXT NOT NULL,
        amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
        currency TEXT NOT NULL DEFAULT 'USD',
        billing_cycle TEXT NOT NULL DEFAULT 'one_time' CHECK (billing_cycle IN ('one_time', 'monthly', 'yearly', 'trial')),
        trial_days INTEGER,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
        decision_mode TEXT CHECK (decision_mode IN ('manual', 'auto')),
        decision_reason TEXT,
        decided_by TEXT,
        requested_by TEXT,
        alias_address TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        decided_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_status_expires ON approvals(status, expires_at);
      CREATE INDEX IF NOT EXISTS idx_approvals_project ON approvals(project_id, created_at);

      CREATE TABLE IF NOT EXISTS receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        alias_id INTEGER REFERENCES aliases(id) ON DELETE SET NULL,
        vendor TEXT NOT NULL,
        description TEXT,
        amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
        currency TEXT NOT NULL DEFAULT 'USD',
        billing_cycle TEXT NOT NULL DEFAULT 'one_time' CHECK (billing_cycle IN ('one_time', 'monthly', 'yearly', 'trial')),
        charged_at TEXT NOT NULL,
        renewal_at TEXT,
        trial_ends_at TEXT,
        cancel_url TEXT,
        invoice_number TEXT,
        source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'email', 'webhook')),
        dedupe_hash TEXT NOT NULL UNIQUE,
        attachment_path TEXT,
        raw_excerpt TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_receipts_project_charged ON receipts(project_id, charged_at);
      CREATE INDEX IF NOT EXISTS idx_receipts_renewal ON receipts(renewal_at);
      CREATE INDEX IF NOT EXISTS idx_receipts_trial_ends ON receipts(trial_ends_at);

      CREATE TABLE IF NOT EXISTS otps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
        alias_id INTEGER REFERENCES aliases(id) ON DELETE SET NULL,
        vendor TEXT NOT NULL,
        code TEXT NOT NULL,
        subject TEXT,
        sender TEXT,
        received_at TEXT NOT NULL,
        expires_at TEXT,
        consumed_at TEXT,
        dedupe_hash TEXT NOT NULL UNIQUE
      );

      CREATE INDEX IF NOT EXISTS idx_otps_received ON otps(received_at);
    `,
  },
  {
    version: 2,
    name: 'accounting_and_lookup_integrity',
    sql: `
      DROP INDEX IF EXISTS idx_aliases_address;
      CREATE UNIQUE INDEX idx_aliases_address_nocase ON aliases(address COLLATE NOCASE);
      CREATE UNIQUE INDEX idx_policy_global ON policies((1)) WHERE project_id IS NULL;
      CREATE INDEX idx_projects_name_nocase ON projects(name COLLATE NOCASE);
      CREATE INDEX idx_receipts_charged ON receipts(charged_at);
      CREATE INDEX idx_approvals_status_created ON approvals(status, created_at);
      ALTER TABLE receipts ADD COLUMN approval_id INTEGER REFERENCES approvals(id);
      ALTER TABLE approvals ADD COLUMN settled_at TEXT;
      CREATE UNIQUE INDEX idx_receipts_approval ON receipts(approval_id) WHERE approval_id IS NOT NULL;
    `,
  },
];
