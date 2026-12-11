import fs from 'node:fs';
import path from 'node:path';
import { LedgerRepository, slugify } from '../db/repository.js';
import type { ReceiptRecord } from '../db/types.js';
import { formatMoney, formatMonthLabel, formatShortDate } from './format.js';
import { containedFile, containedOutputDir, InputError, validTimeZone } from './validation.js';

export interface ExportTaxBundleOptions {
  month: string;
  outDir: string;
  project?: string;
  includeBom?: boolean;
  timezone?: string;
}

export interface ExportTaxBundleResult {
  month: string;
  timezone: string;
  outDir: string;
  csvPath: string;
  jsonPath: string;
  markdownPath: string;
  receiptCount: number;
  attachmentsCopied: number;
  copiedFiles: string[];
  totalsByCurrency: Record<string, number>;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (typeof value === 'string' && (/^\s*[=+@-]/.test(str) || /^[\t\r\n]/.test(str)))
    str = "'" + str;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(receipts: ReceiptRecord[], includeBom: boolean, timeZone: string): string {
  const header = [
    'id',
    'charged_date',
    'project',
    'vendor',
    'description',
    'amount',
    'amount_cents',
    'currency',
    'billing_cycle',
    'invoice_number',
    'alias',
    'renewal_date',
    'trial_ends_date',
    'cancel_url',
    'source',
    'attachment',
  ];

  const rows = receipts.map((r) => [
    r.id,
    formatShortDate(r.chargedAt, timeZone),
    r.projectName,
    r.vendor,
    r.description ?? '',
    (r.amountCents / 100).toFixed(2),
    r.amountCents,
    r.currency,
    r.billingCycle,
    r.invoiceNumber ?? '',
    r.aliasAddress ?? '',
    r.renewalAt ? formatShortDate(r.renewalAt, timeZone) : '',
    r.trialEndsAt ? formatShortDate(r.trialEndsAt, timeZone) : '',
    r.cancelUrl ?? '',
    r.source,
    r.attachmentPath ? path.basename(r.attachmentPath) : '',
  ]);

  const body = [header, ...rows].map((line) => line.map(escapeCsvCell).join(',')).join('\r\n');

  return `${includeBom ? '\uFEFF' : ''}${body}\r\n`;
}

function markdownText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[|\r\n]/g, ' ')
    .replace(/([\\`*_[\]])/g, '\\$1');
}

function buildMarkdownSummary(
  month: string,
  receipts: ReceiptRecord[],
  totalsByCurrency: Record<string, number>,
  timeZone: string,
  projectFilter?: string,
): string {
  const lines: string[] = [];
  const scope = projectFilter ? ` (${markdownText(projectFilter)})` : '';
  lines.push(`# Monthly receipt summary — ${formatMonthLabel(month)}${scope}`);
  lines.push('');
  lines.push(`Generated at: ${new Date().toISOString()}`);
  lines.push(`Timezone: ${timeZone}`);
  lines.push(`Total receipts: ${receipts.length}`);
  lines.push('');

  lines.push('## Totals by currency');
  lines.push('');
  const currencies = Object.keys(totalsByCurrency).sort();
  if (currencies.length === 0) {
    lines.push('No receipts recorded for this period.');
  } else {
    lines.push('| Currency | Total |');
    lines.push('| --- | ---: |');
    for (const cur of currencies) {
      lines.push(`| ${cur} | ${formatMoney(totalsByCurrency[cur] ?? 0, cur)} |`);
    }
  }
  lines.push('');

  const byProject = new Map<string, Map<string, number>>();
  for (const r of receipts) {
    if (r.billingCycle === 'trial') continue;
    let curMap = byProject.get(r.projectName);
    if (!curMap) {
      curMap = new Map<string, number>();
      byProject.set(r.projectName, curMap);
    }
    curMap.set(r.currency, (curMap.get(r.currency) ?? 0) + r.amountCents);
  }

  lines.push('## Totals by project');
  lines.push('');
  if (byProject.size === 0) {
    lines.push('No project charges recorded.');
  } else {
    lines.push('| Project | Currency | Total |');
    lines.push('| --- | --- | ---: |');
    for (const [project, curMap] of [...byProject.entries()].sort((a, b) =>
      a[0].localeCompare(b[0]),
    )) {
      for (const [cur, cents] of curMap.entries()) {
        lines.push(`| ${markdownText(project)} | ${cur} | ${formatMoney(cents, cur)} |`);
      }
    }
  }
  lines.push('');

  lines.push('## Itemized receipts');
  lines.push('');
  if (receipts.length === 0) {
    lines.push('No itemized receipts.');
  } else {
    lines.push('| Date | Project | Vendor | Cycle | Invoice | Amount |');
    lines.push('| --- | --- | --- | --- | --- | ---: |');
    for (const r of receipts) {
      lines.push(
        `| ${formatShortDate(r.chargedAt, timeZone)} | ${markdownText(r.projectName)} | ${markdownText(r.vendor)} | ${r.billingCycle.replace('_', ' ')} | ${markdownText(r.invoiceNumber ?? '—')} | ${formatMoney(r.amountCents, r.currency)} |`,
      );
    }
  }
  lines.push('');
  lines.push(
    'Trial amounts are conversion estimates and are excluded from paid totals. Review imported receipts before using this bundle for bookkeeping.',
  );
  return lines.join('\n');
}

export function exportTaxBundle(
  repo: LedgerRepository,
  options: ExportTaxBundleOptions,
): ExportTaxBundleResult {
  const tz = options.timezone ? validTimeZone(options.timezone) : repo.getConfig().timezone;
  const receipts = repo.listReceipts({
    month: options.month,
    project: options.project,
    timezone: tz,
  });

  const sources = receipts
    .filter((r) => r.attachmentPath)
    .map((r) => ({
      receipt: r,
      source: containedFile(repo.attachmentsDir, r.attachmentPath!),
    }));
  let outDir = path.resolve(options.outDir);
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const realOut = fs.realpathSync(outDir);
  outDir = realOut;
  const totalsByCurrency: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const r of receipts) {
    if (r.billingCycle === 'trial') continue;
    totalsByCurrency[r.currency] = (totalsByCurrency[r.currency] ?? 0) + r.amountCents;
  }

  const csvPath = path.join(outDir, `receipts-${options.month}.csv`);
  const jsonPath = path.join(outDir, `receipts-${options.month}.json`);
  const markdownPath = path.join(outDir, `summary-${options.month}.md`);

  const targets = sources.map(({ receipt, source }) => {
    const projectDir = containedOutputDir(
      outDir,
      path.join('attachments', options.month, slugify(receipt.projectName)),
    );
    const name = `${receipt.id}-${slugify(receipt.vendor)}${path
      .extname(source)
      .replace(/[^a-zA-Z0-9.]/g, '')
      .slice(0, 12)}`;
    return { source, dest: path.join(projectDir, name), id: receipt.id };
  });
  const allPaths = [csvPath, jsonPath, markdownPath, ...targets.map((t) => t.dest)];
  if (allPaths.some((file) => fs.existsSync(file)))
    throw new InputError('Export files already exist; choose a new output directory', 409);
  const attachmentNames = new Map(targets.map((t) => [t.id, path.relative(outDir, t.dest)]));
  const exportedReceipts = receipts.map((r) => ({
    ...r,
    attachmentPath: attachmentNames.get(r.id) ?? null,
  }));
  const written: string[] = [];
  const write = (file: string, content: string) => {
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    written.push(file);
  };
  try {
    write(csvPath, buildCsv(exportedReceipts, options.includeBom ?? false, tz));

    const jsonPayload = {
      month: options.month,
      timezone: tz,
      projectFilter: options.project ?? null,
      generatedAt: new Date().toISOString(),
      receiptCount: receipts.length,
      totalsByCurrency,
      receipts: exportedReceipts,
    };
    write(jsonPath, `${JSON.stringify(jsonPayload, null, 2)}\n`);

    const markdown = buildMarkdownSummary(
      options.month,
      receipts,
      totalsByCurrency,
      tz,
      options.project,
    );
    write(markdownPath, markdown);

    const copiedFiles: string[] = [];
    for (const { source, dest } of targets) {
      fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
      written.push(dest);
      if (process.platform !== 'win32') fs.chmodSync(dest, 0o600);
      copiedFiles.push(dest);
    }

    return {
      month: options.month,
      timezone: tz,
      outDir,
      csvPath,
      jsonPath,
      markdownPath,
      receiptCount: receipts.length,
      attachmentsCopied: copiedFiles.length,
      copiedFiles,
      totalsByCurrency,
    };
  } catch (error) {
    for (const file of written) fs.unlinkSync(file);
    throw error;
  }
}
