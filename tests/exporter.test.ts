import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportTaxBundle } from '../src/core/exporter.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('monthly tax bundle exporter', () => {
  it('writes UTF-8 CSV (with BOM option), JSON, Markdown summary, and organized attachment copies', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-export-data-'));
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-export-out-'));
    tempDirs.push(dataDir, outDir);

    const conn = openLedgerDatabase(dataDir);
    const repo = new LedgerRepository(conn.db);
    try {
      const proj = repo.ensureProject('tilltest');
      const attachmentFile = path.join(conn.attachmentsDir, 'invoice-1001.pdf');
      fs.writeFileSync(attachmentFile, '%PDF-1.4 sample receipt', 'utf8');

      repo.createReceipt({
        projectId: proj.id,
        vendor: 'Fly.io',
        description: 'Machines, volumes, and bandwidth',
        amountCents: 4250,
        currency: 'USD',
        billingCycle: 'monthly',
        chargedAt: '2026-12-05T10:00:00.000Z',
        invoiceNumber: 'INV-1001',
        source: 'email',
        attachmentPath: attachmentFile,
      });

      const res = exportTaxBundle(repo, {
        month: '2026-12',
        outDir,
        includeBom: true,
      });

      expect(res.receiptCount).toBe(1);
      expect(res.attachmentsCopied).toBe(1);
      expect(res.totalsByCurrency['USD']).toBe(4250);

      const csv = fs.readFileSync(res.csvPath, 'utf8');
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv).toContain('"Machines, volumes, and bandwidth"');
      expect(csv).toContain('42.50');

      const json = JSON.parse(fs.readFileSync(res.jsonPath, 'utf8')) as {
        receiptCount: number;
        totalsByCurrency: Record<string, number>;
      };
      expect(json.receiptCount).toBe(1);
      expect(json.totalsByCurrency['USD']).toBe(4250);

      const md = fs.readFileSync(res.markdownPath, 'utf8');
      expect(md).toContain('# Monthly Receipt Summary — December 2026');
      expect(md).toContain('$42.50');
      expect(md).toContain('INV-1001');

      const copiedAttachment = res.copiedFiles[0]!;
      expect(fs.existsSync(copiedAttachment)).toBe(true);
      expect(copiedAttachment).toContain(path.join('attachments', '2026-12', 'tilltest'));
    } finally {
      conn.close();
    }
  });
});
