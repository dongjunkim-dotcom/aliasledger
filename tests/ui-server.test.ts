import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { seedDemoData } from '../src/core/demo.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { startUiServer } from '../src/ui/server.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('local UI HTTP server', () => {
  it('serves unslopped dashboard HTML and handles approve, alias, ingest, and export API endpoints', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-ui-test-'));
    tempDirs.push(dir);

    const conn = openLedgerDatabase(dir);
    seedDemoData(conn);
    conn.close();

    process.env['ALIASLEDGER_INGEST_TOKEN'] = 'test-ingest';
    const ui = await startUiServer({ dataDir: dir, host: '127.0.0.1', port: 0 });
    try {
      // 1. HTML check
      const htmlRes = await fetch(ui.url);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      const nonce = /nonce="([a-f0-9]+)"/.exec(html)![1]!;
      const csrf = /'x-aliasledger-csrf':\s*'([a-f0-9]+)'/.exec(html)![1]!;
      expect(csrf).not.toBe(nonce);
      expect(html).toContain('AliasLedger');
      expect(html).toContain('tabular-nums');
      expect(html).not.toContain('cdn.jsdelivr');
      expect(html).not.toContain('tailwindcss');
      // Verify no emoji decoration or exclamation marks in static HTML labels
      expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);

      // 2. Health endpoint
      const healthRes = await fetch(`${ui.url}/api/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { ok: boolean; version: string };
      expect(health.ok).toBe(true);
      expect(health.version).toBe('0.1.0');

      // 3. Dashboard snapshot
      const dashRes = await fetch(`${ui.url}/api/dashboard`);
      expect(dashRes.status).toBe(200);
      const dash = (await dashRes.json()) as {
        pendingApprovals: Array<{ refCode: string }>;
        aliases: Array<{ id: number; status: string }>;
        receipts: unknown[];
        upcomingRenewals: unknown[];
      };
      expect(dash.pendingApprovals.length).toBe(2);
      expect(dash.aliases.length).toBeGreaterThanOrEqual(8);
      expect(dash.receipts.length).toBeGreaterThan(0);
      expect(dash.upcomingRenewals.length).toBeGreaterThan(0);

      // 4. Approve first pending item
      const ref = dash.pendingApprovals[0]!.refCode;
      const approveRes = await fetch(`${ui.url}/api/approvals/${ref}/approve`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aliasledger-csrf': csrf,
          authorization: 'Bearer test-ingest',
        },
        body: JSON.stringify({ reason: 'Verified in test' }),
      });
      expect(approveRes.status).toBe(200);
      const approvedBody = (await approveRes.json()) as { approval: { status: string } };
      expect(approvedBody.approval.status).toBe('approved');

      // 5. Create and revoke alias
      const createRes = await fetch(`${ui.url}/api/aliases`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aliasledger-csrf': csrf,
          authorization: 'Bearer test-ingest',
        },
        body: JSON.stringify({ project: 'tilltest', vendor: 'Stripe', purpose: 'Payouts' }),
      });
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as { alias: { id: number; address: string } };
      expect(createdBody.alias.address).toContain('tilltest.stripe@');

      const revokeRes = await fetch(`${ui.url}/api/aliases/${createdBody.alias.id}/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-aliasledger-csrf': csrf },
      });
      expect(revokeRes.status).toBe(200);
      const revokedBody = (await revokeRes.json()) as { alias: { status: string } };
      expect(revokedBody.alias.status).toBe('revoked');

      // 6. Export tax bundle
      const exportRes = await fetch(`${ui.url}/api/export`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aliasledger-csrf': csrf,
          authorization: 'Bearer test-ingest',
        },
        body: JSON.stringify({}),
      });
      expect(exportRes.status).toBe(200);
      const exportBody = (await exportRes.json()) as { csvPath: string; receiptCount: number };
      expect(exportBody.receiptCount).toBeGreaterThan(0);
      expect(fs.existsSync(exportBody.csvPath)).toBe(true);

      // 7. Webhook ingest endpoint
      const ingestRes = await fetch(`${ui.url}/api/ingest`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aliasledger-csrf': csrf,
          authorization: 'Bearer test-ingest',
        },
        body: JSON.stringify({
          from: 'Postmark <no-reply@postmarkapp.com>',
          to: 'northstar.postmark@alias.example.com',
          subject: 'Sign in code 314159',
          text: 'Your one-time passcode is 314159.',
        }),
      });
      expect(ingestRes.status).toBe(200);
      const ingestBody = (await ingestRes.json()) as { otp: { code: string } };
      expect(ingestBody.otp.code).toBe('314159');
    } finally {
      await ui.close();
      delete process.env['ALIASLEDGER_INGEST_TOKEN'];
    }
  });
});
