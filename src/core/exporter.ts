import fs from 'node:fs';
import path from 'node:path';
import { LedgerRepository, slugify } from '../db/repository.js';
import type { ReceiptRecord } from '../db/types.js';
import { formatMoney, formatMonthLabel, formatShortDate } from './format.js';

export interface ExportTaxBundleOptions {
  month: string;
  outDir: string;
  project?: string;
  includeBom?: boolean;
}

export interface ExportTaxBundleResult {
  month: string;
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
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(receipts: ReceiptRecord[], includeBom: boolean): string {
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
    formatShortDate(r.chargedAt),
    r.projectName,
    r.vendor,
    r.description ?? '',
    (r.amountCents / 100).toFixed(2),
    r.amountCents,
    r.currency,
    r.billingCycle,
    r.invoiceNumber ?? '',
    r.aliasAddress ?? '',
    r.renewalAt ? formatShortDate(r.renewalAt) : '',
    r.trialEndsAt ? formatShortDate(r.trialEndsAt) : '',
    r.cancelUrl ?? '',
    r.source,
    r.attachmentPath ? path.basename(r.attachmentPath) : '',
  ]);

  const body = [header, ...rows]
    .map((line) => line.map(escapeCsvCell).join(','))
    .join('\r\n');

  return `${includeBom ? '\uFEFF' : ''}${body}\r\n`;
}

function buildMarkdownSummary(
  month: string,
  receipts: ReceiptRecord[],
  totalsByCurrency: Record<string, number>,
  projectFilter?: string
): string {
  const lines: string[] = [];
  const scope = projectFilter ? ` (${projectFilter})` : '';
  lines.push(`# Monthly Receipt Summary — ${formatMonthLabel(month)}${scope}`);
  lines.push('');
  lines.push(`Generated at: ${new Date().toISOString()}`);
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
      a[0].localeCompare(b[0])
    )) {
      for (const [cur, cents] of curMap.entries()) {
        lines.push(`| ${project} | ${cur} | ${formatMoney(cents, cur)} |`);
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
        `| ${formatShortDate(r.chargedAt)} | ${r.projectName} | ${r.vendor} | ${r.billingCycle.replace('_', ' ')} | ${r.invoiceNumber ?? '—'} | ${formatMoney(r.amountCents, r.currency)} |`
      );
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function exportTaxBundle(
  repo: LedgerRepository,
  options: ExportTaxBundleOptions
): ExportTaxBundleResult {
  const outDir = path.resolve(options.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const receipts = repo.listReceipts({
    month: options.month,
    project: options.project,
  });

  const totalsByCurrency: Record<string, number> = {};
  for (const r of receipts) {
    totalsByCurrency[r.currency] = (totalsByCurrency[r.currency] ?? 0) + r.amountCents;
  }

  const csvPath = path.join(outDir, `receipts-${options.month}.csv`);
  const jsonPath = path.join(outDir, `receipts-${options.month}.json`);
  const markdownPath = path.join(outDir, `summary-${options.month}.md`);

  fs.writeFileSync(csvPath, buildCsv(receipts, options.includeBom ?? false), 'utf8');

  const jsonPayload = {
    month: options.month,
    projectFilter: options.project ?? null,
    generatedAt: new Date().toISOString(),
    receiptCount: receipts.length,
    totalsByCurrency,
    receipts,
  };
  fs.writeFileSync(jsonPath, `${JSON.stringify(jsonPayload, null, 2)}\n`, 'utf8');

  const markdown = buildMarkdownSummary(
    options.month,
    receipts,
    totalsByCurrency,
    options.project
  );
  fs.writeFileSync(markdownPath, markdown, 'utf8');

  const copiedFiles: string[] = [];
  for (const r of receipts) {
    if (!r.attachmentPath || !fs.existsSync(r.attachmentPath)) continue;
    const projectDir = path.join(outDir, 'attachments', options.month, slugify(r.projectName));
    fs.mkdirSync(projectDir, { recursive: true });
    const destName = `${formatShortDate(r.chargedAt)}-${slugify(r.vendor)}-${path.basename(r.attachmentPath)}`;
    const destPath = path.join(projectDir, destName);
    fs.copyFileSync(r.attachmentPath, destPath);
    copiedFiles.push(destPath);
  }

  return {
    month: options.month,
    outDir,
    csvPath,
    jsonPath,
    markdownPath,
    receiptCount: receipts.length,
    attachmentsCopied: copiedFiles.length,
    copiedFiles,
    totalsByCurrency,
  };
}
