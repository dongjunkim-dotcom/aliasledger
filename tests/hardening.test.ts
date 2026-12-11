import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueAlias, buildAliasAddress } from '../src/core/alias.js';
import { parseEmail, ingestEmail } from '../src/core/email-parser.js';
import { exportTaxBundle } from '../src/core/exporter.js';
import { parseAmountToCents } from '../src/core/format.js';
import { evaluateSpendApproval } from '../src/core/policy.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { currentMonthKey, LedgerRepository } from '../src/db/repository.js';
import {
  readEmailFile,
  containedFile,
  containedOutputDir,
} from '../src/core/validation.js';
import { startUiServer, type UiServerHandle } from '../src/ui/server.js';

const cleanups: Array<() => unknown> = [];
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-hardening-'));
  const conn = openLedgerDatabase(dir);
  cleanups.push(() => {
    conn.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, conn, repo: new LedgerRepository(conn.db) };
}
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function receipt(
  repo: LedgerRepository,
  project = 'project',
  currency = 'USD',
  amountCents = 1000,
) {
  return {
    projectId: repo.ensureProject(project).id,
    vendor: 'Vendor',
    amountCents,
    currency,
    billingCycle: 'one_time' as const,
    chargedAt: new Date().toISOString(),
    source: 'manual' as const,
  };
}

describe('accounting integrity', () => {
  it('separates currency totals, project rows, previous spend and caps; excludes trial estimates', () => {
    const { repo } = fixture();
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 5000, currency: 'USD' });
    repo.createReceipt(receipt(repo));
    repo.createReceipt(receipt(repo, 'project', 'GBP', 2000));
    repo.createReceipt(receipt(repo, 'project', 'KRW', 1_000_000));
    repo.createReceipt({ ...receipt(repo), billingCycle: 'trial', amountCents: 9999 });
    const summary = repo.getSpendSummary();
    expect(summary.currency).toBeNull();
    expect(summary.totalSpentCents).toBeNull();
    expect(summary.byCurrency.map((t) => [t.currency, t.totalSpentCents])).toEqual([
      ['GBP', 2000],
      ['KRW', 1_000_000],
      ['USD', 1000],
    ]);
    expect(summary.byProject.find((p) => p.currency === 'GBP')?.monthlyCapCents).toBeNull();
    expect(summary.byProject.find((p) => p.currency === 'USD')?.remainingCapCents).toBe(4000);
    expect(repo.getProjectMonthSpendCents(repo.ensureProject('project').id)).toBe(1000);
  });

  it('reserves pending and approved budget and settles a receipt exactly once', async () => {
    const { repo } = fixture();
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 5000, autoApproveUnderCents: 3000 });
    const request = {
      project: 'project',
      vendor: 'Vendor',
      description: 'Purchase',
      amountCents: 3000,
    };
    const first = await evaluateSpendApproval(repo, request);
    expect(first.autoApproved).toBe(true);
    const second = await evaluateSpendApproval(repo, request);
    expect(second.blockedByCap).toBe(true);
    expect(second.reservedCents).toBe(3000);
    expect(repo.getSpendSummary().byProject[0]).toMatchObject({
      reservedCents: 3000,
      remainingCapCents: 2000,
    });
    const recorded = {
      ...receipt(repo, 'project', 'USD', 3000),
      approvalRef: first.approval.refCode,
    };
    repo.createReceipt(recorded);
    expect(repo.createReceipt(recorded).deduplicated).toBe(true);
    expect(repo.getApprovalByIdOrRef(first.approval.id)?.settledAt).toBeTruthy();
    expect(repo.getSpendSummary().byProject[0]).toMatchObject({
      reservedCents: 0,
      remainingCapCents: 2000,
    });
    expect(
      repo.getProjectMonthCommitmentCents(first.approval.projectId, currentMonthKey(), 'USD'),
    ).toBe(3000);
    expect(() => repo.createReceipt({ ...recorded, invoiceNumber: 'different' })).toThrow(
      'already has a receipt',
    );
  });

  it('rejects currency mismatch, changed caps, invalid transitions and stale requests', async () => {
    const { repo } = fixture();
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 10000, autoApproveUnderCents: 0 });
    const input = {
      project: 'project',
      vendor: 'Vendor',
      description: 'Purchase',
      amountCents: 1000,
    };
    await expect(evaluateSpendApproval(repo, { ...input, currency: 'KRW' })).rejects.toThrow(
      'does not match',
    );
    const pending = await evaluateSpendApproval(repo, input);
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 500 });
    expect(() => repo.decideApproval(pending.approval.id, 'approved')).toThrow('exceeds');
    repo.decideApproval(pending.approval.id, 'denied');
    expect(() => repo.decideApproval(pending.approval.id, 'approved')).toThrow('already denied');
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 10000 });
    const stale = await evaluateSpendApproval(repo, input, {
      now: new Date(Date.now() - 86400000),
    });
    expect(() => repo.decideApproval(stale.approval.id, 'approved')).toThrow('expired');
    const fresh = await evaluateSpendApproval(repo, input);
    repo.decideApproval(fresh.approval.id, 'approved');
    expect(() => repo.decideApproval(fresh.approval.id, 'approved')).toThrow('already approved');
  });

  it('serializes competing requests from independent Node processes', async () => {
    const { repo, dir } = fixture();
    repo.setPolicy({ projectName: 'parallel', monthlyCapCents: 5000, autoApproveUnderCents: 3000 });
    const run = promisify(execFile);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        run(process.execPath, ['tests/fixtures/request.mjs', dir], { timeout: 10000 }),
      ),
    );
    const statuses = results.map((r) => JSON.parse(r.stdout));
    expect(statuses.filter((s) => s === 'approved')).toHaveLength(1);
    expect(new Set(repo.listApprovals({ status: 'all' }).map((a) => a.refCode)).size).toBe(4);
  });

  it('validates dates, amounts, policy ranges and project relationships', () => {
    const { repo } = fixture();
    expect(() => parseAmountToCents(Number.MAX_VALUE)).toThrow();
    expect(() => parseAmountToCents('1,2')).toThrow();
    expect(() => parseAmountToCents(1.001)).toThrow('decimal');
    expect(() => repo.setPolicy({ approvalTtlMinutes: 0 })).toThrow('TTL');
    expect(() => repo.createReceipt({ ...receipt(repo), chargedAt: '2026-02-30' })).toThrow(
      'calendar',
    );
    expect(() =>
      repo.createReceipt({ ...receipt(repo), chargedAt: '2026-12-01T10:00:00' }),
    ).toThrow('timezone');
    expect(() => repo.createReceipt({ ...receipt(repo), currency: 'ZZZ' })).toThrow('currency');
    const alias = issueAlias(repo, {
      project: 'different',
      vendor: 'Vendor',
      baseEmail: 'owner@example.com',
    }).alias;
    expect(() => repo.createReceipt({ ...receipt(repo), aliasId: alias.id })).toThrow('project');
    expect(() => repo.getSpendSummary({ month: '2026-13' })).toThrow('Month');
  });

  it('settles taxed or discounted receipts within tolerance without double-counting and checks cap on positive delta', async () => {
    const { repo } = fixture();
    repo.setPolicy({ projectName: 'project', monthlyCapCents: 2500, autoApproveUnderCents: 2000 });
    const req = await evaluateSpendApproval(repo, {
      project: 'project',
      vendor: 'Vendor',
      description: 'Pro plan',
      amountCents: 2000,
    });
    expect(req.autoApproved).toBe(true);

    // +50% overage ($30.00 vs $20.00) is rejected by default +15% tolerance
    expect(() =>
      repo.createReceipt({
        ...receipt(repo, 'project', 'USD', 3000),
        approvalRef: req.approval.refCode,
      }),
    ).toThrow('settlement tolerance');

    // +8% taxed invoice ($21.60 vs $20.00) settles cleanly without double-counting
    const settled = repo.createReceipt({
      ...receipt(repo, 'project', 'USD', 2160),
      approvalRef: req.approval.refCode,
    });
    expect(settled.deduplicated).toBe(false);
    expect(settled.receipt.amountCents).toBe(2160);
    expect(repo.getApprovalByIdOrRef(req.approval.id)?.settledAt).toBeTruthy();
    expect(repo.getSpendSummary().byProject[0]).toMatchObject({
      spentCents: 2160,
      reservedCents: 0,
      remainingCapCents: 340,
    });

    // Positive delta within tolerance that breaches monthly cap is still blocked
    repo.setPolicy({ projectName: 'tight', monthlyCapCents: 2100, autoApproveUnderCents: 2000 });
    const tightReq = await evaluateSpendApproval(repo, {
      project: 'tight',
      vendor: 'Vendor',
      description: 'Tight plan',
      amountCents: 2000,
    });
    expect(() =>
      repo.createReceipt({
        ...receipt(repo, 'tight', 'USD', 2160),
        approvalRef: tightReq.approval.refCode,
      }),
    ).toThrow('monthly cap');

    // Discounted invoice below approved amount settles cleanly
    const discounted = repo.createReceipt({
      ...receipt(repo, 'tight', 'USD', 1800),
      approvalRef: tightReq.approval.refCode,
    });
    expect(discounted.receipt.amountCents).toBe(1800);
    expect(repo.getApprovalByIdOrRef(tightReq.approval.id)?.settledAt).toBeTruthy();

    // Deduplicated unlinked receipt reports accurate message instead of blaming another approval
    repo.setPolicy({ projectName: 'unlinked', monthlyCapCents: 10000, autoApproveUnderCents: 2000 });
    const unlinkedApproval = await evaluateSpendApproval(repo, {
      project: 'unlinked',
      vendor: 'Vendor',
      description: 'Item',
      amountCents: 1000,
    });
    repo.createReceipt({
      ...receipt(repo, 'unlinked', 'USD', 1000),
      dedupeHash: 'shared-dedupe-hash',
    });
    expect(() =>
      repo.createReceipt({
        ...receipt(repo, 'unlinked', 'USD', 1000),
        dedupeHash: 'shared-dedupe-hash',
        approvalRef: unlinkedApproval.approval.refCode,
      }),
    ).toThrow('without an approval link');
  });

  it('computes month boundaries accurately for IANA timezones in summaries, caps and exports', async () => {
    const { repo, dir } = fixture();
    // 2026-03-01T08:00:00+09:00 === 2026-02-28T23:00:00.000Z
    const chargedAt = '2026-03-01T08:00:00+09:00';
    expect(currentMonthKey(new Date(chargedAt), 'Asia/Seoul')).toBe('2026-03');
    expect(currentMonthKey(new Date(chargedAt), 'UTC')).toBe('2026-02');
    expect(() => repo.setConfig({ timezone: 'Not/A_Timezone' })).toThrow('Invalid IANA timezone');

    repo.setConfig({ timezone: 'Asia/Seoul' });
    const project = repo.ensureProject('seoul-app');
    repo.createReceipt({
      projectId: project.id,
      vendor: 'Fly.io',
      amountCents: 4500,
      currency: 'USD',
      billingCycle: 'monthly',
      chargedAt,
      source: 'manual',
    });

    // Under Asia/Seoul (configured), lands in 2026-03
    expect(repo.getSpendSummary({ month: '2026-03' }).totalSpentCents).toBe(4500);
    expect(repo.getSpendSummary({ month: '2026-02' }).totalSpentCents).toBe(0);

    // Under explicit UTC override, lands in 2026-02
    expect(repo.getSpendSummary({ month: '2026-03', timezone: 'UTC' }).totalSpentCents).toBe(0);
    expect(repo.getSpendSummary({ month: '2026-02', timezone: 'UTC' }).totalSpentCents).toBe(4500);

    // Tax bundle export respects timezone
    const seoulExport = exportTaxBundle(repo, {
      month: '2026-03',
      outDir: path.join(dir, 'export-seoul'),
      timezone: 'Asia/Seoul',
    });
    expect(seoulExport.receiptCount).toBe(1);
    expect(fs.readFileSync(seoulExport.csvPath, 'utf8')).toContain('2026-03-01');

    const utcExport = exportTaxBundle(repo, {
      month: '2026-02',
      outDir: path.join(dir, 'export-utc'),
      timezone: 'UTC',
    });
    expect(utcExport.receiptCount).toBe(1);
    expect(fs.readFileSync(utcExport.csvPath, 'utf8')).toContain('2026-02-28');
  });
});

describe('email interpretation', () => {
  it.each([
    ['Namecheap', 'Total paid: $1234.56 USD', 123456, 'USD'],
    ['Cloudflare', 'Subtotal: $10.00\nTax: $2.00\nTotal: $12.00', 1200, 'USD'],
    ['OpenAI', 'Amount paid: GBP 20.50', 2050, 'GBP'],
    ['Anthropic', 'Total: €1.234,56', 123456, 'EUR'],
    ['Vercel', 'Total paid: ₩10000', 1000000, 'KRW'],
    ['Paddle', 'Total: ¥1200', 120000, 'JPY'],
    ['Stripe', 'Amount paid: $24.00 CAD', 2400, 'CAD'],
    ['Stripe', 'Amount paid: 18,50 EUR', 1850, 'EUR'],
    ['Shopify', 'Total: CA$12.00', 1200, 'CAD'],
    ['Atlassian', 'Total: A$19.99', 1999, 'AUD'],
    ['Atlassian', 'Total: AU$29.00', 2900, 'AUD'],
    ['Alibaba', 'Total: HK$100.00', 10000, 'HKD'],
    ['GitHub', 'Total: US$15.00', 1500, 'USD'],
    ['Cloud', 'Total: CN¥88.00', 8800, 'CNY'],
    ['Cloud', 'Total: RMB 88.00', 8800, 'CNY'],
  ])('parses representative %s amount lines', (vendor, text, amount, currency) => {
    const parsed = parseEmail({
      from: vendor + ' <billing@example.com>',
      subject: 'Receipt',
      text,
    });
    expect(parsed.amountCents).toBe(amount);
    expect(parsed.currency).toBe(currency);
  });

  it('decodes nested MIME alternatives, UTF-8 quoted-printable, base64 and encoded headers', () => {
    const eml = [
      'From: =?UTF-8?Q?Cloudflare_Billing?= <billing@example.com>',
      'Subject: =?UTF-8?B?UmVjZWlwdA==?=',
      'Content-Type: multipart/mixed; boundary="outer"',
      '',
      '--outer',
      'Content-Type: multipart/alternative; boundary="inner"',
      '',
      '--inner',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Total paid: =E2=82=AC1234.56',
      '--inner',
      'Content-Type: text/html',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('<p>Total paid: €1234.56</p>').toString('base64'),
      '--inner--',
      '--outer',
      'Content-Type: text/plain',
      'Content-Disposition: attachment; filename="note.txt"',
      '',
      'Total paid: $999999',
      '--outer--',
    ].join('\r\n');
    const parsed = parseEmail(eml);
    expect(parsed.vendor).toBe('Cloudflare');
    expect(parsed.subject).toBe('Receipt');
    expect(parsed.amountCents).toBe(123456);
    expect(parsed.currency).toBe('EUR');
    expect(parseEmail({ subject: 'Receipt', html: '<p>Total: &pound;19.99</p>' }).amountCents).toBe(
      1999,
    );
  });

  it.each(['2026', '12345', '007104', '12345678'])(
    'accepts explicit %s verification code',
    (code) => {
      expect(
        parseEmail({ subject: 'Verification code', text: `Your verification code is ${code}` })
          .otpCode,
      ).toBe(code);
    },
  );
  it.each([
    'Copyright 2026',
    'Order number: 123456',
    'Order number\n123456',
    'ZIP code is 12345',
    'Total: $1234.56',
  ])('does not mistake %s for an OTP', (text) => {
    expect(parseEmail({ subject: 'Verify your account', text }).otpCode).toBeNull();
  });
  it('deduplicates undated emails stably and distinguishes body and recipient changes', () => {
    const { repo } = fixture();
    const input = {
      from: 'Billing <billing@example.com>',
      to: 'unknown.project@example.net',
      subject: 'Receipt',
      text: 'Total paid: $10.00',
    };
    const a = ingestEmail(repo, input);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 120000);
    expect(ingestEmail(repo, input).receiptDeduplicated).toBe(true);
    expect(a.resolvedProject).toBe('unassigned');
    expect(parseEmail({ ...input, text: input.text + '\nDifferent invoice' }).dedupeHash).not.toBe(
      a.parsed.dedupeHash,
    );
    expect(parseEmail({ ...input, messageId: 'id', to: 'one@example.com' }).dedupeHash).not.toBe(
      parseEmail({ ...input, messageId: 'id', to: 'two@example.com' }).dedupeHash,
    );
    expect(() => parseEmail({ text: 42 } as never)).toThrow();
    expect(() => parseEmail({ text: 'a'.repeat(1024 * 1024 + 1) })).toThrow();
  });

  it('completes adversarial 128 KiB ReDoS inputs in under 200 ms', () => {
    const probes: Array<{ label: string; input: { subject: string; text?: string; html?: string } }> = [
      { label: 'long digit run', input: { subject: 'Receipt', text: 'Total ' + '1'.repeat(131072) + 'x' } },
      { label: 'repeating decimal', input: { subject: 'Receipt', text: '1.'.repeat(65536) } },
      { label: 'unclosed anchor tags', input: { subject: 'Receipt', html: '<a '.repeat(43000) } },
    ];
    for (const { label, input } of probes) {
      const start = performance.now();
      parseEmail(input);
      const elapsed = performance.now() - start;
      expect(elapsed, `${label} took ${elapsed.toFixed(1)}ms`).toBeLessThan(200);
    }
  });

  it('does not create $0 paid receipts from marketing newsletters with invoice-like strings', () => {
    const { repo } = fixture();
    const res = ingestEmail(repo, {
      from: 'Newsletter <news@vendor.example>',
      subject: 'Spring sale — use order #SPRING-2026 for discounts',
      text: 'Check your invoice #PROMO-2026 inside our spring catalog. No purchase necessary.',
    });
    expect(res.receipt).toBeNull();
    expect(repo.listReceipts()).toHaveLength(0);
  });
});

describe('alias and filesystem boundaries', () => {
  it('validates addresses, retains plus stripping, separates colliding names and respects config changes', () => {
    const { repo } = fixture();
    repo.setConfig({ baseEmail: 'Owner+old@example.com' });
    const first = issueAlias(repo, { project: 'Project', vendor: 'Vendor' }).alias;
    expect(first.address).toBe('owner+project-vendor@example.com');
    expect(repo.findAliasByAddress(first.address.toUpperCase())?.id).toBe(first.id);
    repo.setConfig({ baseEmail: 'new@example.com' });
    expect(issueAlias(repo, { project: 'Project', vendor: 'Vendor' }).reused).toBe(false);
    repo.ensureProject('A B');
    expect(() => repo.ensureProject('A_B')).toThrow('collides');
    expect(() =>
      buildAliasAddress({
        mode: 'plus',
        projectSlug: 'p',
        vendorSlug: 'v',
        baseEmail: 'bad@@example.com',
        customDomain: null,
      }),
    ).toThrow();
    expect(() => repo.setConfig({ customDomain: 'domain/path' })).toThrow();
  });

  it('neutralizes formula prefixes, escapes markdown and refuses unsafe links and attachment sources', () => {
    const { repo, dir, conn } = fixture();
    for (const prefix of ['=', '+', '-', '@', '\t', '\r'])
      repo.createReceipt({
        ...receipt(repo),
        description: prefix + 'plain text',
        dedupeHash: prefix,
      });
    repo.createReceipt({ ...receipt(repo), vendor: '<b>Vendor</b>', invoiceNumber: 'A|B' });
    expect(() => repo.createReceipt({ ...receipt(repo), cancelUrl: 'javascript:void(0)' })).toThrow(
      'HTTP',
    );
    const output = exportTaxBundle(repo, {
      month: currentMonthKey(),
      outDir: path.join(dir, 'export'),
    });
    const csv = fs.readFileSync(output.csvPath, 'utf8');
    for (const prefix of ['=', '+', '-', '@', '\t', '\r'])
      expect(csv).toContain("'" + prefix + 'plain text');
    expect(fs.readFileSync(output.markdownPath, 'utf8')).toContain('&lt;b&gt;Vendor&lt;/b&gt;');
    expect(() =>
      exportTaxBundle(repo, { month: currentMonthKey(), outDir: output.outDir }),
    ).toThrow('already exist');
    const outside = path.join(dir, 'outside.txt');
    fs.writeFileSync(outside, 'private test fixture');
    repo.createReceipt({ ...receipt(repo), attachmentPath: outside, invoiceNumber: 'outside' });
    expect(() =>
      exportTaxBundle(repo, { month: currentMonthKey(), outDir: path.join(dir, 'second') }),
    ).toThrow('allowed directory');
    const good = path.join(conn.attachmentsDir, 'invoice.txt');
    fs.writeFileSync(good, 'safe attachment');
    expect(() => readEmailFile(outside)).toThrow('.eml');
    expect(() => readEmailFile('../outside.eml', path.join(dir, 'inbox'))).toThrow();
    expect(() => containedOutputDir(path.join(dir, 'exports'), '../outside')).toThrow('inside');
  });

  it('rejects UNC and drive-prefixed escape paths lexically before calling fs.realpathSync', () => {
    const { dir } = fixture();
    const inbox = path.join(dir, 'inbox');
    fs.mkdirSync(inbox, { recursive: true });
    const spy = vi.spyOn(fs, 'realpathSync');
    for (const bad of [
      '\\\\attacker.example\\share\\x.eml',
      '//attacker.example/share/x.eml',
      'Z:\\evil\\x.eml',
      'C:relative.eml',
    ]) {
      expect(() => containedFile(inbox, bad), bad).toThrow('allowed directory');
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('requires init or explicit email/domain before issuing aliases', () => {
    const { repo } = fixture();
    expect(() => issueAlias(repo, { project: 'app', vendor: 'Vendor' })).toThrow('init');
    const explicit = issueAlias(repo, {
      project: 'app',
      vendor: 'Vendor',
      baseEmail: 'me@example.com',
    });
    expect(explicit.alias.address).toBe('me+app-vendor@example.com');
  });

  it('sets private database permissions and enables WAL, foreign keys and busy timeout', () => {
    const { conn } = fixture();
    expect(conn.db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
    expect(conn.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(Number(conn.db.prepare('PRAGMA busy_timeout').get()?.timeout)).toBe(5000);
    if (process.platform !== 'win32') expect(fs.statSync(conn.dbPath).mode & 0o777).toBe(0o600);
  });
});

describe('local HTTP boundary', () => {
  let ui: UiServerHandle;
  async function server(token?: string) {
    const { dir } = fixture();
    vi.stubEnv('ALIASLEDGER_INGEST_TOKEN', token);
    ui = await startUiServer({ dataDir: dir, port: 0 });
    cleanups.push(() => ui.close());
    const html = await (await fetch(ui.url)).text();
    const nonce = /nonce="([a-f0-9]+)"/.exec(html)![1]!;
    const csrf = /'x-aliasledger-csrf':\s*'([a-f0-9]+)'/.exec(html)![1]!;
    expect(csrf).not.toBe(nonce);
    return { url: ui.url, port: ui.port, csrf, nonce };
  }
  it('rejects unsupported binding, Host, Origin, missing token and non-JSON mutations, while allowing localhost Host/Origin', async () => {
    await expect(startUiServer({ host: '0.0.0.0', port: 0 })).rejects.toThrow('127.0.0.1');
    const { url, port, csrf, nonce } = await server();
    const localhostStatus = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get(
          url + '/api/health',
          { headers: { host: `localhost:${port}`, origin: `http://localhost:${port}` } },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        )
        .on('error', reject);
    });
    expect(localhostStatus).toBe(200);
    // CSP nonce alone must not satisfy CSRF header check
    expect(
      (
        await fetch(url + '/api/export', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-aliasledger-csrf': nonce },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get(url, { headers: { host: 'untrusted.example' } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    expect(hostStatus).toBe(403);
    expect((await fetch(url, { headers: { origin: 'https://untrusted.example' } })).status).toBe(
      403,
    );
    const headers = { 'content-type': 'application/json' };
    expect(
      (await fetch(url + '/api/aliases', { method: 'POST', headers, body: '{}' })).status,
    ).toBe(403);
    expect(
      (
        await fetch(url + '/api/export', {
          method: 'POST',
          headers: { ...headers, 'x-aliasledger-csrf': csrf, origin: 'null' },
          body: '{}',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(url + '/api/export', {
          method: 'POST',
          headers: { 'x-aliasledger-csrf': csrf },
          body: '{}',
        })
      ).status,
    ).toBe(415);
    expect((await fetch(url + '/api/ingest', { method: 'POST', headers, body: '{}' })).status).toBe(
      503,
    );
  });
  it('requires ingest bearer auth and returns bounded, structured client errors', async () => {
    const { url, csrf } = await server('test-ingest-token');
    const headers = { 'content-type': 'application/json', 'x-aliasledger-csrf': csrf };
    expect((await fetch(url + '/api/ingest', { method: 'POST', headers, body: '{}' })).status).toBe(
      401,
    );
    expect((await fetch(url + '/api/export', { method: 'POST', headers, body: '[]' })).status).toBe(
      400,
    );
    expect((await fetch(url + '/api/export', { method: 'POST', headers, body: '{' })).status).toBe(
      400,
    );
    expect(
      (
        await fetch(url + '/api/export', {
          method: 'POST',
          headers,
          body: JSON.stringify({ text: 'a'.repeat(1024 * 1024) }),
        })
      ).status,
    ).toBe(413);
    expect(
      (await fetch(url + '/api/approvals/missing/approve', { method: 'POST', headers, body: '{}' }))
        .status,
    ).toBe(404);
    expect((await fetch(url + '/api/dashboard?month=2026-13')).status).toBe(400);
    const response = await fetch(url + '/api/ingest', {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer test-ingest-token' },
      body: JSON.stringify({ subject: 'Receipt', text: 'Total paid: $1.00' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});
