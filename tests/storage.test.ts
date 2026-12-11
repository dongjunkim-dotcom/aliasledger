import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it } from 'vitest';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository, currentMonthKey } from '../src/db/repository.js';
import { MIGRATIONS } from '../src/db/schema.js';
import { exportTaxBundle } from '../src/core/exporter.js';
import { containedOutputDir, readEmailFile } from '../src/core/validation.js';
import { parseEmail } from '../src/core/email-parser.js';
import { seedDemoData } from '../src/core/demo.js';
import { issueAlias } from '../src/core/alias.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanups.splice(0).reverse()) close();
});
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-storage-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

it('keeps trial estimates separate from payments and returns distinct dated events', () => {
  const conn = openLedgerDatabase(tempDir());
  cleanups.push(() => conn.close());
  const repo = new LedgerRepository(conn.db);
  const input = {
    projectId: repo.ensureProject('project').id,
    vendor: 'Vendor',
    amountCents: 1000,
    currency: 'USD',
    source: 'manual' as const,
    chargedAt: '2026-12-01',
    trialEndsAt: '2026-12-05',
    renewalAt: '2026-12-10',
  };
  repo.createReceipt({ ...input, billingCycle: 'trial' });
  expect(
    repo.listUpcomingRenewals(14, new Date('2026-12-01')).map((event) => event.eventType),
  ).toEqual(['trial_end', 'renewal']);
  expect(repo.createReceipt({ ...input, billingCycle: 'monthly' }).deduplicated).toBe(false);
  expect(repo.getSpendSummary({ month: '2026-12' }).totalSpentCents).toBe(1000);
});

it('reuses a suffixed replacement alias and separates vendors with colliding slugs', () => {
  const conn = openLedgerDatabase(tempDir());
  cleanups.push(() => conn.close());
  const repo = new LedgerRepository(conn.db);
  repo.setConfig({ baseEmail: 'owner@example.com' });
  const input = { project: 'project', vendor: 'A B' };
  const original = issueAlias(repo, input);
  repo.revokeAlias(original.alias.id);
  const replacement = issueAlias(repo, input);
  expect(issueAlias(repo, input).alias.id).toBe(replacement.alias.id);
  expect(issueAlias(repo, { ...input, vendor: 'A_B' }).alias.id).not.toBe(replacement.alias.id);
});

it('upgrades a version-one ledger in place without changing existing data', () => {
  const dir = tempDir();
  const db = new DatabaseSync(path.join(dir, 'ledger.db'));
  db.exec(MIGRATIONS[0]!.sql);
  db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT,applied_at TEXT)');
  db.prepare('INSERT INTO schema_migrations VALUES(1,?,?)').run(
    'initial_schema',
    new Date().toISOString(),
  );
  db.prepare('INSERT INTO projects(name,slug,created_at,updated_at) VALUES(?,?,?,?)').run(
    'Legacy',
    'legacy',
    '2026-01-01',
    '2026-01-01',
  );
  db.close();
  const conn = openLedgerDatabase(dir);
  cleanups.push(() => conn.close());
  expect(new LedgerRepository(conn.db).listProjects()[0]?.name).toBe('Legacy');
  expect(conn.db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get()?.count).toBe(2);
  expect(
    conn.db
      .prepare('PRAGMA table_info(approvals)')
      .all()
      .some((row) => row.name === 'settled_at'),
  ).toBe(true);
});

it('rejects attachment and output junctions that escape their intended roots', () => {
  const dir = tempDir();
  const conn = openLedgerDatabase(dir);
  cleanups.push(() => conn.close());
  const repo = new LedgerRepository(conn.db);
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'sample.txt'), 'local test fixture');
  const link = path.join(conn.attachmentsDir, 'linked');
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  repo.createReceipt({
    projectId: repo.ensureProject('project').id,
    vendor: 'Vendor',
    amountCents: 100,
    currency: 'USD',
    billingCycle: 'one_time',
    chargedAt: new Date().toISOString(),
    source: 'manual',
    attachmentPath: path.join(link, 'sample.txt'),
  });
  expect(() =>
    exportTaxBundle(repo, { month: currentMonthKey(), outDir: path.join(dir, 'export') }),
  ).toThrow('allowed directory');
  const output = path.join(dir, 'outputs');
  fs.mkdirSync(output);
  fs.symlinkSync(
    outside,
    path.join(output, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  expect(() => containedOutputDir(output, 'linked/new')).toThrow('regular directories');
  expect(fs.existsSync(path.join(outside, 'new'))).toBe(false);
});

it('bounds local file reads and only imports regular email files', () => {
  const dir = tempDir();
  const oversized = path.join(dir, 'large.eml');
  fs.writeFileSync(oversized, 'a'.repeat(1024 * 1024 + 1));
  expect(() => readEmailFile(oversized)).toThrow('1 MiB');
  fs.mkdirSync(path.join(dir, 'directory.eml'));
  expect(() => readEmailFile(path.join(dir, 'directory.eml'))).toThrow();
  const small = path.join(dir, 'receipt.json');
  fs.writeFileSync(small, '{"subject":"Receipt","text":"Total: $1.00"}');
  expect(readEmailFile(small, dir)).toContain('Receipt');
});

it('refuses demo initialization over a populated ledger', () => {
  const conn = openLedgerDatabase(tempDir());
  cleanups.push(() => conn.close());
  const repo = new LedgerRepository(conn.db);
  repo.ensureProject('Existing');
  expect(() => seedDemoData(conn)).toThrow('empty ledger');
  expect(repo.listProjects()).toHaveLength(1);
});

it('rejects impossible extracted dates and decodes a declared legacy charset', () => {
  expect(
    parseEmail({ subject: 'Receipt', text: 'Total: $1.00\nRenewal date: 2026-02-30' }).renewalAt,
  ).toBeNull();
  expect(
    parseEmail({ subject: 'Receipt', text: 'Total: $1.00\nTrial ends April 31, 2026' }).trialEndsAt,
  ).toBeNull();
  const parsed = parseEmail(
    [
      'Subject: Receipt',
      'Content-Type: text/plain; charset=iso-8859-1',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Total: =A319.99',
    ].join('\n'),
  );
  expect(parsed.currency).toBe('GBP');
  expect(parsed.amountCents).toBe(1999);
});
