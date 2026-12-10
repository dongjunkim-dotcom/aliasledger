import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import {
  openLedgerDatabase,
  LedgerRepository,
  seedDemoData,
  startUiServer,
} from '../../src/index.js';

test('dashboard renders real data, supports mutations, escapes text and remains usable on mobile', async ({
  page,
}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-browser-'));
  const conn = openLedgerDatabase(dir);
  seedDemoData(conn);
  const repo = new LedgerRepository(conn.db);
  const project = repo.ensureProject('Literal <b>text</b>');
  repo.createReceipt({
    projectId: project.id,
    vendor: 'Vendor <b>text</b>',
    description: 'Literal & "quoted" text',
    amountCents: 2000,
    currency: 'GBP',
    billingCycle: 'monthly',
    chargedAt: new Date().toISOString(),
    renewalAt: new Date().toISOString(),
    source: 'manual',
  });
  // A historical database can contain URL schemes rejected by the new input boundary.
  conn.db
    .prepare('UPDATE receipts SET cancel_url = ? WHERE project_id = ?')
    .run('javascript:void(0)', project.id);
  conn.close();
  const ui = await startUiServer({ dataDir: dir, port: 0 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.goto(ui.url);
    await expect(page.locator('#stat-spend')).toContainText('£20.00');
    await expect(page.locator('#stat-spend')).toContainText('$153.40');
    await expect(page.locator('#renewals-list')).toContainText('Vendor <b>text</b>');
    await expect(page.locator('#renewals-list b')).toHaveCount(0);
    await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
    await page.getByLabel('Chart currency').selectOption('USD');
    await page.screenshot({ path: 'tmp-audit-desktop.png', fullPage: true });
    await page.locator('[data-approve]').first().click();
    await expect(page.locator('#nav-pending-count')).toHaveText('1');
    await page.getByRole('button', { name: 'New alias', exact: true }).click();
    await page.getByLabel('Project', { exact: true }).fill('browser-project');
    await page.getByLabel('Vendor', { exact: true }).fill('Vendor');
    await page.getByRole('button', { name: 'Issue alias', exact: true }).click();
    await expect(page.locator('#aliases-tbody')).toContainText('browser-project');
    await page.getByRole('button', { name: 'Export tax bundle', exact: true }).click();
    await expect(page.locator('#toast')).toContainText('Exported');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: 'tmp-audit-mobile.png', fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.getByRole('button', { name: 'Policies', exact: true }).click();
    await page.keyboard.press('/');
    await expect(page.getByLabel('Search aliases')).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    await ui.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
