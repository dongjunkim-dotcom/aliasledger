import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function parseToolJson(result: Record<string, unknown>): Record<string, unknown> {
  const items = result.content as Array<{ type: string; text?: string }>;
  const first = items[0];
  if (!first || typeof first.text !== 'string') {
    throw new Error('Missing text content in MCP tool result');
  }
  return JSON.parse(first.text) as Record<string, unknown>;
}

describe('MCP stdio server end-to-end integration', () => {
  it('lists all 10 tools and executes alias, approval, receipt, ingest, summary, renewals, and export flows', async () => {
    const cliEntry = path.resolve('dist/cli/index.js');
    expect(fs.existsSync(cliEntry)).toBe(true);

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-mcp-data-'));
    const exportDir = path.join(dataDir, 'exports', 'test');
    tempDirs.push(dataDir);

    const initConn = openLedgerDatabase(dataDir);
    new LedgerRepository(initConn.db).setConfig({ baseEmail: 'ops@example.com' });
    initConn.close();

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliEntry, 'mcp', '--data-dir', dataDir],
    });
    const client = new Client({
      name: 'aliasledger-test-client',
      version: '0.1.0',
    });

    await client.connect(transport);
    try {
      const list = await client.listTools();
      for (const [name, args] of [
        ['check_approval_status', { idOrRef: 'APR-404' }],
        ['record_receipt', { project: 'test', vendor: 'Vendor', amount: -1 }],
        ['get_spend_summary', { month: '2026-13' }],
        ['ingest_email', {}],
        ['export_tax_bundle', { month: '2026-12', outDir: '../outside' }],
        ['ingest_email', { filePath: '../outside.eml' }],
        ['ingest_email', { subject: 'Test', text: 'Hi', project: 'p'.repeat(501) }],
      ] as const) {
        const invalid = await client.callTool({ name, arguments: args });
        expect(invalid.isError, name).toBe(true);
      }
      const toolNames = list.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        'check_approval_status',
        'create_alias',
        'export_tax_bundle',
        'get_spend_summary',
        'ingest_email',
        'list_aliases',
        'list_upcoming_renewals',
        'record_receipt',
        'request_spend_approval',
        'revoke_alias',
      ]);

      // 1. create_alias
      const createdAlias = parseToolJson(
        await client.callTool({
          name: 'create_alias',
          arguments: {
            project: 'tilltest',
            vendor: 'Namecheap',
            purpose: 'Domain registration',
          },
        }),
      );
      expect(String(createdAlias['address'])).toContain('tilltest-namecheap');

      // 2. list_aliases
      const listed = parseToolJson(
        await client.callTool({
          name: 'list_aliases',
          arguments: { project: 'tilltest' },
        }),
      );
      expect(listed['count']).toBe(1);

      // 3. request_spend_approval -> pending by default (autoApproveUnder = 0)
      const approvalReq = parseToolJson(
        await client.callTool({
          name: 'request_spend_approval',
          arguments: {
            project: 'tilltest',
            vendor: 'Namecheap',
            description: 'Register tilltest.dev for 1 year',
            amount: 14.98,
            billingCycle: 'yearly',
            requestedBy: 'integration-test',
            aliasAddress: String(createdAlias['address']),
          },
        }),
      );
      expect(approvalReq['status']).toBe('pending');
      const refCode = String(approvalReq['refCode']);
      expect(refCode).toBe('APR-001');

      // 4. check_approval_status
      const statusCheck = parseToolJson(
        await client.callTool({
          name: 'check_approval_status',
          arguments: { idOrRef: refCode },
        }),
      );
      expect(statusCheck['status']).toBe('pending');

      // 5. record_receipt with upcoming trial end
      const soonIso = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();
      const recorded = parseToolJson(
        await client.callTool({
          name: 'record_receipt',
          arguments: {
            project: 'tilltest',
            vendor: 'Sentry',
            amount: 26,
            billingCycle: 'trial',
            trialEndsAt: soonIso,
            cancelUrl: 'https://sentry.io/settings/billing/',
            invoiceNumber: 'SNT-001',
          },
        }),
      );
      expect(recorded['deduplicated']).toBe(false);

      // 6. ingest_email with OTP + receipt
      const ingested = parseToolJson(
        await client.callTool({
          name: 'ingest_email',
          arguments: {
            from: 'Resend <billing@resend.com>',
            to: String(createdAlias['address']),
            subject: 'Your Resend receipt and code 618429',
            text: 'Verification code: 618429\nTotal Paid: $20.00 USD\nInvoice #RS-9901',
          },
        }),
      );
      expect((ingested['otp'] as Record<string, unknown>)?.['code']).toBe('618429');
      expect((ingested['receipt'] as Record<string, unknown>)?.['amountCents']).toBe(2000);

      // 7. get_spend_summary
      const summary = parseToolJson(
        await client.callTool({
          name: 'get_spend_summary',
          arguments: { project: 'tilltest' },
        }),
      );
      expect(summary['totalSpentCents']).toBe(2000);
      expect(summary['pendingCount']).toBe(1);

      // 8. list_upcoming_renewals
      const renewals = parseToolJson(
        await client.callTool({
          name: 'list_upcoming_renewals',
          arguments: { days: 10 },
        }),
      );
      expect(renewals['count']).toBe(1);

      // 9. export_tax_bundle
      const currentMonth = String(summary['month']);
      const exported = parseToolJson(
        await client.callTool({
          name: 'export_tax_bundle',
          arguments: { month: currentMonth, outDir: exportDir },
        }),
      );
      expect(exported['receiptCount']).toBe(2);
      expect(fs.existsSync(String(exported['csvPath']))).toBe(true);

      // 10. revoke_alias
      const revoked = parseToolJson(
        await client.callTool({
          name: 'revoke_alias',
          arguments: { idOrAddress: String(createdAlias['address']) },
        }),
      );
      expect((revoked['alias'] as Record<string, unknown>)?.['status']).toBe('revoked');
    } finally {
      await client.close();
    }
  });
});
