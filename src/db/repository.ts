import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AliasMode,
  AliasRecord,
  AliasStatus,
  ApprovalRecord,
  ApprovalStatus,
  BillingCycle,
  DecisionMode,
  LedgerConfig,
  OtpRecord,
  PolicyRecord,
  ProjectRecord,
  ProjectSpendSummary,
  ReceiptRecord,
  ReceiptSource,
  SpendSummaryResult,
  UpcomingRenewal,
} from './types.js';

export const DEFAULT_CONFIG: LedgerConfig = {
  aliasMode: 'plus',
  baseEmail: 'builder@example.com',
  customDomain: null,
  defaultCurrency: 'USD',
  webhookUrl: null,
  telegramBotToken: null,
  telegramChatId: null,
  slackWebhookUrl: null,
};

export function slugify(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : 'default';
}

export function currentMonthKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function previousMonthKey(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    return currentMonthKey();
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const d = new Date(Date.UTC(year, month - 2, 1));
  return currentMonthKey(d);
}

export function monthDateBounds(monthKey: string): { startIso: string; endIso: string } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    throw new Error(`Invalid month format "${monthKey}". Expected YYYY-MM`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error(`Invalid month number in "${monthKey}". Expected 01 through 12`);
  }
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0));
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export class LedgerRepository {
  constructor(private readonly db: DatabaseSync) {}

  // --- Config ---

  getConfig(): LedgerConfig {
    const rows = this.db
      .prepare('SELECT key, value FROM config')
      .all() as Array<{ key: string; value: string }>;
    const map = new Map<string, string>(rows.map((r) => [r.key, r.value]));
    return {
      aliasMode: (map.get('alias_mode') as AliasMode | undefined) ?? DEFAULT_CONFIG.aliasMode,
      baseEmail: map.get('base_email') ?? DEFAULT_CONFIG.baseEmail,
      customDomain: map.get('custom_domain') || null,
      defaultCurrency: map.get('default_currency') ?? DEFAULT_CONFIG.defaultCurrency,
      webhookUrl: map.get('webhook_url') || null,
      telegramBotToken: map.get('telegram_bot_token') || null,
      telegramChatId: map.get('telegram_chat_id') || null,
      slackWebhookUrl: map.get('slack_webhook_url') || null,
    };
  }

  setConfig(partial: Partial<LedgerConfig>): LedgerConfig {
    const now = new Date().toISOString();
    const entries: Array<[string, string | null | undefined]> = [
      ['alias_mode', partial.aliasMode],
      ['base_email', partial.baseEmail],
      ['custom_domain', partial.customDomain],
      ['default_currency', partial.defaultCurrency],
      ['webhook_url', partial.webhookUrl],
      ['telegram_bot_token', partial.telegramBotToken],
      ['telegram_chat_id', partial.telegramChatId],
      ['slack_webhook_url', partial.slackWebhookUrl],
    ];
    const upsert = this.db.prepare(
      `INSERT INTO config (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );
    const del = this.db.prepare('DELETE FROM config WHERE key = ?');

    for (const [key, value] of entries) {
      if (value === undefined) continue;
      if (value === null || value === '') {
        del.run(key);
      } else {
        upsert.run(key, value, now);
      }
    }
    return this.getConfig();
  }

  // --- Projects ---

  ensureProject(name: string, description?: string | null): ProjectRecord {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new Error('Project name must not be empty');
    }
    const slug = slugify(trimmed);
    const existing = this.db
      .prepare('SELECT * FROM projects WHERE slug = ? OR lower(name) = lower(?)')
      .get(slug, trimmed) as Record<string, unknown> | undefined;

    if (existing) {
      if (description !== undefined && description !== null && existing['description'] !== description) {
        const now = new Date().toISOString();
        this.db
          .prepare('UPDATE projects SET description = ?, updated_at = ? WHERE id = ?')
          .run(description, now, Number(existing['id']));
        return this.getProjectById(Number(existing['id']))!;
      }
      return mapProject(existing);
    }

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        'INSERT INTO projects (name, slug, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(trimmed, slug, description ?? null, now, now);
    return this.getProjectById(Number(res.lastInsertRowid))!;
  }

  getProjectById(id: number): ProjectRecord | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapProject(row) : null;
  }

  getProjectByNameOrSlug(nameOrSlug: string): ProjectRecord | null {
    const trimmed = nameOrSlug.trim();
    const slug = slugify(trimmed);
    const row = this.db
      .prepare('SELECT * FROM projects WHERE slug = ? OR lower(name) = lower(?)')
      .get(slug, trimmed) as Record<string, unknown> | undefined;
    return row ? mapProject(row) : null;
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapProject);
  }

  // --- Aliases ---

  createAliasRecord(input: {
    projectId: number;
    vendor: string;
    vendorSlug: string;
    address: string;
    mode: AliasMode;
    purpose?: string | null;
    notes?: string | null;
  }): AliasRecord {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO aliases (project_id, vendor, vendor_slug, address, mode, status, purpose, notes, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
      .run(
        input.projectId,
        input.vendor.trim(),
        input.vendorSlug,
        input.address.toLowerCase(),
        input.mode,
        input.purpose ?? null,
        input.notes ?? null,
        now
      );
    return this.getAliasById(Number(res.lastInsertRowid))!;
  }

  getAliasById(id: number): AliasRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, p.name AS project_name, p.slug AS project_slug
         FROM aliases a
         JOIN projects p ON p.id = a.project_id
         WHERE a.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapAlias(row) : null;
  }

  findAliasByAddress(address: string): AliasRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, p.name AS project_name, p.slug AS project_slug
         FROM aliases a
         JOIN projects p ON p.id = a.project_id
         WHERE lower(a.address) = lower(?)`
      )
      .get(address.trim()) as Record<string, unknown> | undefined;
    return row ? mapAlias(row) : null;
  }

  listAliases(filters?: { project?: string; status?: AliasStatus | 'all' }): AliasRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.project) {
      const slug = slugify(filters.project);
      clauses.push('(p.slug = ? OR lower(p.name) = lower(?))');
      params.push(slug, filters.project.trim());
    }
    if (filters?.status && filters.status !== 'all') {
      clauses.push('a.status = ?');
      params.push(filters.status);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT a.*, p.name AS project_name, p.slug AS project_slug
         FROM aliases a
         JOIN projects p ON p.id = a.project_id
         ${where}
         ORDER BY a.status ASC, a.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapAlias);
  }

  revokeAlias(idOrAddress: number | string): AliasRecord | null {
    const target =
      typeof idOrAddress === 'number' || /^\d+$/.test(String(idOrAddress))
        ? this.getAliasById(Number(idOrAddress))
        : this.findAliasByAddress(String(idOrAddress));
    if (!target) return null;

    if (target.status === 'revoked') {
      return target;
    }

    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE aliases SET status = 'revoked', revoked_at = ? WHERE id = ?")
      .run(now, target.id);
    return this.getAliasById(target.id);
  }

  // --- Policies ---

  setPolicy(input: {
    projectName?: string | null;
    monthlyCapCents?: number | null;
    autoApproveUnderCents?: number;
    currency?: string;
    requireApprovalForTrials?: boolean;
    approvalTtlMinutes?: number;
  }): PolicyRecord {
    const now = new Date().toISOString();
    let projectId: number | null = null;
    if (input.projectName) {
      const project = this.ensureProject(input.projectName);
      projectId = project.id;
    }

    const existing =
      projectId === null
        ? (this.db.prepare('SELECT * FROM policies WHERE project_id IS NULL').get() as
            | Record<string, unknown>
            | undefined)
        : (this.db.prepare('SELECT * FROM policies WHERE project_id = ?').get(projectId) as
            | Record<string, unknown>
            | undefined);

    const monthlyCapCents =
      input.monthlyCapCents !== undefined
        ? input.monthlyCapCents
        : existing
          ? (existing['monthly_cap_cents'] as number | null)
          : null;
    const autoApproveUnderCents =
      input.autoApproveUnderCents !== undefined
        ? input.autoApproveUnderCents
        : existing
          ? Number(existing['auto_approve_under_cents'])
          : 0;
    const currency =
      input.currency !== undefined
        ? input.currency.toUpperCase()
        : existing
          ? String(existing['currency'])
          : this.getConfig().defaultCurrency;
    const requireApprovalForTrials =
      input.requireApprovalForTrials !== undefined
        ? input.requireApprovalForTrials
          ? 1
          : 0
        : existing
          ? Number(existing['require_approval_for_trials'])
          : 1;
    const approvalTtlMinutes =
      input.approvalTtlMinutes !== undefined
        ? input.approvalTtlMinutes
        : existing
          ? Number(existing['approval_ttl_minutes'])
          : 60;

    if (existing) {
      this.db
        .prepare(
          `UPDATE policies
           SET monthly_cap_cents = ?, auto_approve_under_cents = ?, currency = ?,
               require_approval_for_trials = ?, approval_ttl_minutes = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          monthlyCapCents,
          autoApproveUnderCents,
          currency,
          requireApprovalForTrials,
          approvalTtlMinutes,
          now,
          Number(existing['id'])
        );
      return this.getPolicyById(Number(existing['id']))!;
    }

    const res = this.db
      .prepare(
        `INSERT INTO policies (
           project_id, monthly_cap_cents, auto_approve_under_cents, currency,
           require_approval_for_trials, approval_ttl_minutes, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        monthlyCapCents,
        autoApproveUnderCents,
        currency,
        requireApprovalForTrials,
        approvalTtlMinutes,
        now
      );
    return this.getPolicyById(Number(res.lastInsertRowid))!;
  }

  getPolicyById(id: number): PolicyRecord | null {
    const row = this.db
      .prepare(
        `SELECT pol.*, p.name AS project_name
         FROM policies pol
         LEFT JOIN projects p ON p.id = pol.project_id
         WHERE pol.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapPolicy(row) : null;
  }

  getEffectivePolicy(projectId: number): PolicyRecord {
    const projectRow = this.db
      .prepare(
        `SELECT pol.*, p.name AS project_name
         FROM policies pol
         LEFT JOIN projects p ON p.id = pol.project_id
         WHERE pol.project_id = ?`
      )
      .get(projectId) as Record<string, unknown> | undefined;
    if (projectRow) {
      return mapPolicy(projectRow);
    }

    const globalRow = this.db
      .prepare(
        `SELECT pol.*, NULL AS project_name
         FROM policies pol
         WHERE pol.project_id IS NULL`
      )
      .get() as Record<string, unknown> | undefined;
    if (globalRow) {
      return mapPolicy(globalRow);
    }

    return {
      id: 0,
      projectId: null,
      projectName: null,
      monthlyCapCents: null,
      autoApproveUnderCents: 0,
      currency: this.getConfig().defaultCurrency,
      requireApprovalForTrials: true,
      approvalTtlMinutes: 60,
      updatedAt: new Date().toISOString(),
    };
  }

  listPolicies(): PolicyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT pol.*, p.name AS project_name
         FROM policies pol
         LEFT JOIN projects p ON p.id = pol.project_id
         ORDER BY CASE WHEN pol.project_id IS NULL THEN 0 ELSE 1 END, p.name ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapPolicy);
  }

  // --- Approvals ---

  expireStaleApprovals(nowIso: string = new Date().toISOString()): number {
    const res = this.db
      .prepare(
        `UPDATE approvals
         SET status = 'expired', decision_mode = 'auto',
             decision_reason = 'Approval request timed out before decision',
             decided_at = ?
         WHERE status = 'pending' AND expires_at <= ?`
      )
      .run(nowIso, nowIso);
    return Number(res.changes);
  }

  createApproval(input: {
    projectId: number;
    vendor: string;
    description: string;
    amountCents: number;
    currency: string;
    billingCycle: BillingCycle;
    trialDays?: number | null;
    status: ApprovalStatus;
    decisionMode?: DecisionMode | null;
    decisionReason?: string | null;
    decidedBy?: string | null;
    requestedBy?: string | null;
    aliasAddress?: string | null;
    metadata?: Record<string, unknown> | null;
    expiresAt: string;
    createdAt?: string;
    decidedAt?: string | null;
  }): ApprovalRecord {
    const now = input.createdAt ?? new Date().toISOString();
    const countRow = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM approvals').get() as {
      max_id: number;
    };
    const nextNum = Number(countRow.max_id) + 1;
    const refCode = `APR-${String(nextNum).padStart(3, '0')}`;

    const res = this.db
      .prepare(
        `INSERT INTO approvals (
           ref_code, project_id, vendor, description, amount_cents, currency, billing_cycle,
           trial_days, status, decision_mode, decision_reason, decided_by, requested_by,
           alias_address, metadata_json, created_at, expires_at, decided_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        refCode,
        input.projectId,
        input.vendor.trim(),
        input.description.trim(),
        input.amountCents,
        input.currency.toUpperCase(),
        input.billingCycle,
        input.trialDays ?? null,
        input.status,
        input.decisionMode ?? null,
        input.decisionReason ?? null,
        input.decidedBy ?? null,
        input.requestedBy ?? null,
        input.aliasAddress ?? null,
        input.metadata ? JSON.stringify(input.metadata) : null,
        now,
        input.expiresAt,
        input.decidedAt ?? null
      );
    return this.getApprovalByIdOrRef(Number(res.lastInsertRowid), { skipExpire: true })!;
  }

  getApprovalByIdOrRef(
    idOrRef: number | string,
    options?: { skipExpire?: boolean; nowIso?: string }
  ): ApprovalRecord | null {
    if (!options?.skipExpire) {
      this.expireStaleApprovals(options?.nowIso);
    }
    const str = String(idOrRef).trim();
    const isNumeric = /^\d+$/.test(str);
    const row = isNumeric
      ? (this.db
          .prepare(
            `SELECT ap.*, p.name AS project_name
             FROM approvals ap
             JOIN projects p ON p.id = ap.project_id
             WHERE ap.id = ?`
          )
          .get(Number(str)) as Record<string, unknown> | undefined)
      : (this.db
          .prepare(
            `SELECT ap.*, p.name AS project_name
             FROM approvals ap
             JOIN projects p ON p.id = ap.project_id
             WHERE upper(ap.ref_code) = upper(?)`
          )
          .get(str) as Record<string, unknown> | undefined);
    return row ? mapApproval(row) : null;
  }

  listApprovals(filters?: {
    status?: ApprovalStatus | 'all';
    project?: string;
    limit?: number;
    nowIso?: string;
  }): ApprovalRecord[] {
    this.expireStaleApprovals(filters?.nowIso);
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.status && filters.status !== 'all') {
      clauses.push('ap.status = ?');
      params.push(filters.status);
    }
    if (filters?.project) {
      const slug = slugify(filters.project);
      clauses.push('(p.slug = ? OR lower(p.name) = lower(?))');
      params.push(slug, filters.project.trim());
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters?.limit ? `LIMIT ${Math.max(1, Math.min(500, Math.floor(filters.limit)))}` : '';

    const rows = this.db
      .prepare(
        `SELECT ap.*, p.name AS project_name
         FROM approvals ap
         JOIN projects p ON p.id = ap.project_id
         ${where}
         ORDER BY CASE WHEN ap.status = 'pending' THEN 0 ELSE 1 END, ap.created_at DESC
         ${limitSql}`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapApproval);
  }

  decideApproval(
    idOrRef: number | string,
    decision: 'approved' | 'denied',
    options?: { reason?: string; decidedBy?: string; nowIso?: string }
  ): ApprovalRecord {
    const existing = this.getApprovalByIdOrRef(idOrRef, { nowIso: options?.nowIso });
    if (!existing) {
      throw new Error(`Approval "${idOrRef}" not found`);
    }
    if (existing.status !== 'pending') {
      throw new Error(
        `Approval ${existing.refCode} is already ${existing.status} and cannot be changed`
      );
    }

    const now = options?.nowIso ?? new Date().toISOString();
    const defaultReason =
      decision === 'approved' ? 'Approved by owner' : 'Denied by owner';
    this.db
      .prepare(
        `UPDATE approvals
         SET status = ?, decision_mode = 'manual', decision_reason = ?, decided_by = ?, decided_at = ?
         WHERE id = ?`
      )
      .run(
        decision,
        options?.reason?.trim() || defaultReason,
        options?.decidedBy ?? 'owner',
        now,
        existing.id
      );
    return this.getApprovalByIdOrRef(existing.id, { skipExpire: true })!;
  }

  // --- Receipts ---

  createReceipt(input: {
    projectId: number;
    aliasId?: number | null;
    vendor: string;
    description?: string | null;
    amountCents: number;
    currency: string;
    billingCycle: BillingCycle;
    chargedAt: string;
    renewalAt?: string | null;
    trialEndsAt?: string | null;
    cancelUrl?: string | null;
    invoiceNumber?: string | null;
    source: ReceiptSource;
    dedupeHash?: string;
    attachmentPath?: string | null;
    rawExcerpt?: string | null;
  }): { receipt: ReceiptRecord; deduplicated: boolean } {
    const dedupeHash =
      input.dedupeHash ??
      crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            input.projectId,
            input.vendor.trim().toLowerCase(),
            input.amountCents,
            input.currency.toUpperCase(),
            input.chargedAt,
            input.invoiceNumber ?? '',
            input.description ?? '',
          ])
        )
        .digest('hex');

    const existing = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name, a.address AS alias_address
         FROM receipts r
         JOIN projects p ON p.id = r.project_id
         LEFT JOIN aliases a ON a.id = r.alias_id
         WHERE r.dedupe_hash = ?`
      )
      .get(dedupeHash) as Record<string, unknown> | undefined;

    if (existing) {
      return { receipt: mapReceipt(existing), deduplicated: true };
    }

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO receipts (
           project_id, alias_id, vendor, description, amount_cents, currency, billing_cycle,
           charged_at, renewal_at, trial_ends_at, cancel_url, invoice_number, source,
           dedupe_hash, attachment_path, raw_excerpt, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.projectId,
        input.aliasId ?? null,
        input.vendor.trim(),
        input.description ?? null,
        input.amountCents,
        input.currency.toUpperCase(),
        input.billingCycle,
        input.chargedAt,
        input.renewalAt ?? null,
        input.trialEndsAt ?? null,
        input.cancelUrl ?? null,
        input.invoiceNumber ?? null,
        input.source,
        dedupeHash,
        input.attachmentPath ?? null,
        input.rawExcerpt ?? null,
        now
      );
    return { receipt: this.getReceiptById(Number(res.lastInsertRowid))!, deduplicated: false };
  }

  getReceiptById(id: number): ReceiptRecord | null {
    const row = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name, a.address AS alias_address
         FROM receipts r
         JOIN projects p ON p.id = r.project_id
         LEFT JOIN aliases a ON a.id = r.alias_id
         WHERE r.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapReceipt(row) : null;
  }

  listReceipts(filters?: {
    project?: string;
    month?: string;
    limit?: number;
  }): ReceiptRecord[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filters?.project) {
      const slug = slugify(filters.project);
      clauses.push('(p.slug = ? OR lower(p.name) = lower(?))');
      params.push(slug, filters.project.trim());
    }
    if (filters?.month) {
      const { startIso, endIso } = monthDateBounds(filters.month);
      clauses.push('r.charged_at >= ? AND r.charged_at < ?');
      params.push(startIso, endIso);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limitSql = filters?.limit ? `LIMIT ${Math.max(1, Math.min(500, Math.floor(filters.limit)))}` : '';

    const rows = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name, a.address AS alias_address
         FROM receipts r
         JOIN projects p ON p.id = r.project_id
         LEFT JOIN aliases a ON a.id = r.alias_id
         ${where}
         ORDER BY r.charged_at DESC, r.id DESC
         ${limitSql}`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(mapReceipt);
  }

  getProjectMonthSpendCents(projectId: number, monthKey: string = currentMonthKey()): number {
    const { startIso, endIso } = monthDateBounds(monthKey);
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total
         FROM receipts
         WHERE project_id = ? AND charged_at >= ? AND charged_at < ?`
      )
      .get(projectId, startIso, endIso) as { total: number };
    return Number(row.total);
  }

  getSpendSummary(options?: { project?: string; month?: string }): SpendSummaryResult {
    this.expireStaleApprovals();
    const month = options?.month ?? currentMonthKey();
    const prevMonth = previousMonthKey(month);
    const currBounds = monthDateBounds(month);
    const prevBounds = monthDateBounds(prevMonth);
    const currency = this.getConfig().defaultCurrency;

    let projects = this.listProjects();
    if (options?.project) {
      const targetSlug = slugify(options.project);
      projects = projects.filter(
        (p) => p.slug === targetSlug || p.name.toLowerCase() === options.project!.trim().toLowerCase()
      );
    }

    const byProject: ProjectSpendSummary[] = [];
    let totalSpentCents = 0;
    let previousMonthTotalSpentCents = 0;
    let totalReceiptCount = 0;
    let totalPendingCount = 0;
    let totalPendingAmountCents = 0;
    let sumCaps = 0;
    let hasAnyCap = false;

    for (const proj of projects) {
      const currRow = this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_cents), 0) AS spent, COUNT(*) AS cnt
           FROM receipts
           WHERE project_id = ? AND charged_at >= ? AND charged_at < ?`
        )
        .get(proj.id, currBounds.startIso, currBounds.endIso) as { spent: number; cnt: number };

      const prevRow = this.db
        .prepare(
          `SELECT COALESCE(SUM(amount_cents), 0) AS spent
           FROM receipts
           WHERE project_id = ? AND charged_at >= ? AND charged_at < ?`
        )
        .get(proj.id, prevBounds.startIso, prevBounds.endIso) as { spent: number };

      const pendRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_cents), 0) AS amt
           FROM approvals
           WHERE project_id = ? AND status = 'pending'`
        )
        .get(proj.id) as { cnt: number; amt: number };

      const policy = this.getEffectivePolicy(proj.id);
      const spentCents = Number(currRow.spent);
      const prevSpentCents = Number(prevRow.spent);
      const cap = policy.monthlyCapCents;
      if (cap !== null) {
        sumCaps += cap;
        hasAnyCap = true;
      }

      totalSpentCents += spentCents;
      previousMonthTotalSpentCents += prevSpentCents;
      totalReceiptCount += Number(currRow.cnt);
      totalPendingCount += Number(pendRow.cnt);
      totalPendingAmountCents += Number(pendRow.amt);

      byProject.push({
        projectId: proj.id,
        projectName: proj.name,
        projectSlug: proj.slug,
        spentCents,
        previousMonthSpentCents: prevSpentCents,
        monthlyCapCents: cap,
        remainingCapCents: cap !== null ? cap - spentCents : null,
        utilizationPercent:
          cap !== null && cap > 0 ? Math.round((spentCents / cap) * 1000) / 10 : null,
        receiptCount: Number(currRow.cnt),
        pendingCount: Number(pendRow.cnt),
        pendingAmountCents: Number(pendRow.amt),
        currency: policy.currency || currency,
      });
    }

    byProject.sort((a, b) => b.spentCents - a.spentCents || a.projectName.localeCompare(b.projectName));

    const vendorClauses = ['r.charged_at >= ? AND r.charged_at < ?'];
    const vendorParams: Array<string | number> = [currBounds.startIso, currBounds.endIso];
    if (options?.project) {
      const targetSlug = slugify(options.project);
      vendorClauses.push('(p.slug = ? OR lower(p.name) = lower(?))');
      vendorParams.push(targetSlug, options.project.trim());
    }

    const vendorRows = this.db
      .prepare(
        `SELECT r.vendor, r.currency, COALESCE(SUM(r.amount_cents), 0) AS spent, COUNT(*) AS cnt
         FROM receipts r
         JOIN projects p ON p.id = r.project_id
         WHERE ${vendorClauses.join(' AND ')}
         GROUP BY r.vendor, r.currency
         ORDER BY spent DESC, r.vendor ASC`
      )
      .all(...vendorParams) as Array<{
      vendor: string;
      currency: string;
      spent: number;
      cnt: number;
    }>;

    const globalPolicy = this.db
      .prepare('SELECT monthly_cap_cents FROM policies WHERE project_id IS NULL')
      .get() as { monthly_cap_cents: number | null } | undefined;

    const totalMonthlyCapCents = hasAnyCap
      ? sumCaps
      : (globalPolicy?.monthly_cap_cents ?? null);

    return {
      month,
      previousMonth: prevMonth,
      currency,
      totalSpentCents,
      previousMonthTotalSpentCents,
      totalMonthlyCapCents,
      receiptCount: totalReceiptCount,
      pendingCount: totalPendingCount,
      pendingAmountCents: totalPendingAmountCents,
      byProject,
      byVendor: vendorRows.map((v) => ({
        vendor: v.vendor,
        spentCents: Number(v.spent),
        receiptCount: Number(v.cnt),
        currency: v.currency,
      })),
    };
  }

  listUpcomingRenewals(days: number = 14, referenceDate: Date = new Date()): UpcomingRenewal[] {
    const startMs = referenceDate.getTime() - 24 * 60 * 60 * 1000; // include today/yesterday edge
    const endMs = referenceDate.getTime() + days * 24 * 60 * 60 * 1000;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();

    const rows = this.db
      .prepare(
        `SELECT r.*, p.name AS project_name, a.address AS alias_address
         FROM receipts r
         JOIN projects p ON p.id = r.project_id
         LEFT JOIN aliases a ON a.id = r.alias_id
         WHERE (r.trial_ends_at IS NOT NULL AND r.trial_ends_at >= ? AND r.trial_ends_at <= ?)
            OR (r.renewal_at IS NOT NULL AND r.renewal_at >= ? AND r.renewal_at <= ?)
         ORDER BY COALESCE(r.trial_ends_at, r.renewal_at) ASC`
      )
      .all(startIso, endIso, startIso, endIso) as Array<Record<string, unknown>>;

    const results: UpcomingRenewal[] = [];
    for (const row of rows) {
      const receipt = mapReceipt(row);
      const trialEnd = receipt.trialEndsAt;
      const renewalAt = receipt.renewalAt;
      const eventType: 'trial_end' | 'renewal' =
        trialEnd && trialEnd >= startIso && trialEnd <= endIso ? 'trial_end' : 'renewal';
      const eventDate = eventType === 'trial_end' ? trialEnd! : renewalAt!;
      const daysUntil = Math.ceil(
        (new Date(eventDate).getTime() - referenceDate.getTime()) / (24 * 60 * 60 * 1000)
      );
      results.push({
        receiptId: receipt.id,
        projectId: receipt.projectId,
        projectName: receipt.projectName,
        vendor: receipt.vendor,
        description: receipt.description,
        amountCents: receipt.amountCents,
        currency: receipt.currency,
        billingCycle: receipt.billingCycle,
        eventType,
        eventDate,
        daysUntil,
        cancelUrl: receipt.cancelUrl,
        aliasAddress: receipt.aliasAddress,
      });
    }

    results.sort((a, b) => new Date(a.eventDate).getTime() - new Date(b.eventDate).getTime());
    return results;
  }

  // --- OTPs ---

  createOtp(input: {
    projectId?: number | null;
    aliasId?: number | null;
    vendor: string;
    code: string;
    subject?: string | null;
    sender?: string | null;
    receivedAt: string;
    expiresAt?: string | null;
    dedupeHash?: string;
  }): { otp: OtpRecord; deduplicated: boolean } {
    const dedupeHash =
      input.dedupeHash ??
      crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            input.vendor.trim().toLowerCase(),
            input.code.trim(),
            input.receivedAt,
            input.sender ?? '',
          ])
        )
        .digest('hex');

    const existing = this.db
      .prepare(
        `SELECT o.*, p.name AS project_name, a.address AS alias_address
         FROM otps o
         LEFT JOIN projects p ON p.id = o.project_id
         LEFT JOIN aliases a ON a.id = o.alias_id
         WHERE o.dedupe_hash = ?`
      )
      .get(dedupeHash) as Record<string, unknown> | undefined;

    if (existing) {
      return { otp: mapOtp(existing), deduplicated: true };
    }

    const res = this.db
      .prepare(
        `INSERT INTO otps (
           project_id, alias_id, vendor, code, subject, sender, received_at, expires_at, dedupe_hash
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.projectId ?? null,
        input.aliasId ?? null,
        input.vendor.trim(),
        input.code.trim(),
        input.subject ?? null,
        input.sender ?? null,
        input.receivedAt,
        input.expiresAt ?? null,
        dedupeHash
      );

    const inserted = this.db
      .prepare(
        `SELECT o.*, p.name AS project_name, a.address AS alias_address
         FROM otps o
         LEFT JOIN projects p ON p.id = o.project_id
         LEFT JOIN aliases a ON a.id = o.alias_id
         WHERE o.id = ?`
      )
      .get(Number(res.lastInsertRowid)) as Record<string, unknown>;

    return { otp: mapOtp(inserted), deduplicated: false };
  }

  listRecentOtps(limit: number = 10): OtpRecord[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT o.*, p.name AS project_name, a.address AS alias_address
         FROM otps o
         LEFT JOIN projects p ON p.id = o.project_id
         LEFT JOIN aliases a ON a.id = o.alias_id
         ORDER BY o.received_at DESC, o.id DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapOtp);
  }
}

function mapProject(row: Record<string, unknown>): ProjectRecord {
  return {
    id: Number(row['id']),
    name: String(row['name']),
    slug: String(row['slug']),
    description: row['description'] ? String(row['description']) : null,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

function mapAlias(row: Record<string, unknown>): AliasRecord {
  return {
    id: Number(row['id']),
    projectId: Number(row['project_id']),
    projectName: String(row['project_name']),
    projectSlug: String(row['project_slug']),
    vendor: String(row['vendor']),
    vendorSlug: String(row['vendor_slug']),
    address: String(row['address']),
    mode: String(row['mode']) as AliasMode,
    status: String(row['status']) as AliasStatus,
    purpose: row['purpose'] ? String(row['purpose']) : null,
    notes: row['notes'] ? String(row['notes']) : null,
    createdAt: String(row['created_at']),
    revokedAt: row['revoked_at'] ? String(row['revoked_at']) : null,
  };
}

function mapPolicy(row: Record<string, unknown>): PolicyRecord {
  return {
    id: Number(row['id']),
    projectId: row['project_id'] !== null && row['project_id'] !== undefined ? Number(row['project_id']) : null,
    projectName: row['project_name'] ? String(row['project_name']) : null,
    monthlyCapCents:
      row['monthly_cap_cents'] !== null && row['monthly_cap_cents'] !== undefined
        ? Number(row['monthly_cap_cents'])
        : null,
    autoApproveUnderCents: Number(row['auto_approve_under_cents']),
    currency: String(row['currency']),
    requireApprovalForTrials: Number(row['require_approval_for_trials']) === 1,
    approvalTtlMinutes: Number(row['approval_ttl_minutes']),
    updatedAt: String(row['updated_at']),
  };
}

function mapApproval(row: Record<string, unknown>): ApprovalRecord {
  return {
    id: Number(row['id']),
    refCode: String(row['ref_code']),
    projectId: Number(row['project_id']),
    projectName: String(row['project_name']),
    vendor: String(row['vendor']),
    description: String(row['description']),
    amountCents: Number(row['amount_cents']),
    currency: String(row['currency']),
    billingCycle: String(row['billing_cycle']) as BillingCycle,
    trialDays: row['trial_days'] !== null && row['trial_days'] !== undefined ? Number(row['trial_days']) : null,
    status: String(row['status']) as ApprovalStatus,
    decisionMode: row['decision_mode'] ? (String(row['decision_mode']) as DecisionMode) : null,
    decisionReason: row['decision_reason'] ? String(row['decision_reason']) : null,
    decidedBy: row['decided_by'] ? String(row['decided_by']) : null,
    requestedBy: row['requested_by'] ? String(row['requested_by']) : null,
    aliasAddress: row['alias_address'] ? String(row['alias_address']) : null,
    metadataJson: row['metadata_json'] ? String(row['metadata_json']) : null,
    createdAt: String(row['created_at']),
    expiresAt: String(row['expires_at']),
    decidedAt: row['decided_at'] ? String(row['decided_at']) : null,
  };
}

function mapReceipt(row: Record<string, unknown>): ReceiptRecord {
  return {
    id: Number(row['id']),
    projectId: Number(row['project_id']),
    projectName: String(row['project_name']),
    aliasId: row['alias_id'] !== null && row['alias_id'] !== undefined ? Number(row['alias_id']) : null,
    aliasAddress: row['alias_address'] ? String(row['alias_address']) : null,
    vendor: String(row['vendor']),
    description: row['description'] ? String(row['description']) : null,
    amountCents: Number(row['amount_cents']),
    currency: String(row['currency']),
    billingCycle: String(row['billing_cycle']) as BillingCycle,
    chargedAt: String(row['charged_at']),
    renewalAt: row['renewal_at'] ? String(row['renewal_at']) : null,
    trialEndsAt: row['trial_ends_at'] ? String(row['trial_ends_at']) : null,
    cancelUrl: row['cancel_url'] ? String(row['cancel_url']) : null,
    invoiceNumber: row['invoice_number'] ? String(row['invoice_number']) : null,
    source: String(row['source']) as ReceiptSource,
    dedupeHash: String(row['dedupe_hash']),
    attachmentPath: row['attachment_path'] ? String(row['attachment_path']) : null,
    rawExcerpt: row['raw_excerpt'] ? String(row['raw_excerpt']) : null,
    createdAt: String(row['created_at']),
  };
}

function mapOtp(row: Record<string, unknown>): OtpRecord {
  return {
    id: Number(row['id']),
    projectId: row['project_id'] !== null && row['project_id'] !== undefined ? Number(row['project_id']) : null,
    projectName: row['project_name'] ? String(row['project_name']) : null,
    aliasId: row['alias_id'] !== null && row['alias_id'] !== undefined ? Number(row['alias_id']) : null,
    aliasAddress: row['alias_address'] ? String(row['alias_address']) : null,
    vendor: String(row['vendor']),
    code: String(row['code']),
    subject: row['subject'] ? String(row['subject']) : null,
    sender: row['sender'] ? String(row['sender']) : null,
    receivedAt: String(row['received_at']),
    expiresAt: row['expires_at'] ? String(row['expires_at']) : null,
    consumedAt: row['consumed_at'] ? String(row['consumed_at']) : null,
    dedupeHash: String(row['dedupe_hash']),
  };
}
