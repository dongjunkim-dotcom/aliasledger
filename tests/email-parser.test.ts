import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { issueAlias } from '../src/core/alias.js';
import { ingestEmail } from '../src/core/email-parser.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';

const tempDirs: string[] = [];

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-email-test-'));
  tempDirs.push(dir);
  const conn = openLedgerDatabase(dir);
  const repo = new LedgerRepository(conn.db);
  return { conn, repo };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('deterministic email parser and ingestion', () => {
  it('extracts invoice amount, renewal date, invoice number, and cancel URL idempotently', () => {
    const { conn, repo } = createTempRepo();
    try {
      repo.setConfig({ aliasMode: 'domain', customDomain: 'alias.example.org' });
      issueAlias(repo, { project: 'tilltest', vendor: 'Fly.io' });

      const eml = [
        'From: "Fly.io Billing" <billing@fly.io>',
        'To: tilltest.fly-io@alias.example.org',
        'Subject: Your Fly.io monthly receipt (Invoice #FLY-2026-0912)',
        'Date: Thu, 03 Dec 2026 09:30:00 +0000',
        'Message-ID: <inv-fly-0912@fly.io>',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Thank you for your monthly subscription payment.',
        'Invoice Number: FLY-2026-0912',
        'Total Paid: $38.40 USD',
        'Next billing date: Jan 3, 2027',
        'Manage your subscription or cancel anytime at https://fly.io/dashboard/billing/cancel',
      ].join('\r\n');

      const first = ingestEmail(repo, eml);
      expect(first.resolvedProject).toBe('tilltest');
      expect(first.resolvedAlias).toBe('tilltest.fly-io@alias.example.org');
      expect(first.receiptDeduplicated).toBe(false);
      expect(first.receipt).not.toBeNull();
      expect(first.receipt?.amountCents).toBe(3840);
      expect(first.receipt?.currency).toBe('USD');
      expect(first.receipt?.billingCycle).toBe('monthly');
      expect(first.receipt?.invoiceNumber).toBe('FLY-2026-0912');
      expect(first.receipt?.renewalAt?.slice(0, 10)).toBe('2027-01-03');
      expect(first.receipt?.cancelUrl).toBe('https://fly.io/dashboard/billing/cancel');

      // Re-ingesting the exact same email must be idempotent
      const second = ingestEmail(repo, eml);
      expect(second.receiptDeduplicated).toBe(true);
      expect(second.receipt?.id).toBe(first.receipt?.id);
      expect(repo.listReceipts()).toHaveLength(1);
    } finally {
      conn.close();
    }
  });

  it('extracts OTP verification codes and trial conversion dates', () => {
    const { conn, repo } = createTempRepo();
    try {
      repo.setConfig({ baseEmail: 'builder@example.com' });
      issueAlias(repo, { project: 'northstar', vendor: 'Resend' });
      issueAlias(repo, { project: 'briefmark', vendor: 'Linear' });
      const otpEml = [
        'From: Resend <no-reply@resend.com>',
        'To: builder+northstar-resend@example.com',
        'Subject: Your verification code is 739104',
        'Date: Thu, 10 Dec 2026 14:00:00 +0000',
        'Message-ID: <otp-739104@resend.com>',
        '',
        'Use verification code: 739104 to finish signing in.',
        'This code expires in 10 minutes.',
      ].join('\n');

      const otpRes = ingestEmail(repo, otpEml);
      expect(otpRes.resolvedProject).toBe('northstar');
      expect(otpRes.otp?.code).toBe('739104');
      expect(otpRes.otpDeduplicated).toBe(false);
      expect(otpRes.receipt).toBeNull();

      const trialRes = ingestEmail(repo, {
        from: 'Linear <billing@linear.app>',
        to: 'builder+briefmark-linear@example.com',
        subject: 'Your 14-day free trial has started',
        date: '2026-12-01T12:00:00.000Z',
        text: 'Your free trial ends on December 15, 2026. After that you will be charged $16.00/mo. Cancel at https://linear.app/settings/billing',
      });

      expect(trialRes.resolvedProject).toBe('briefmark');
      expect(trialRes.receipt?.billingCycle).toBe('trial');
      expect(trialRes.receipt?.amountCents).toBe(1600);
      expect(trialRes.receipt?.trialEndsAt?.slice(0, 10)).toBe('2026-12-15');
      expect(trialRes.receipt?.cancelUrl).toBe('https://linear.app/settings/billing');
    } finally {
      conn.close();
    }
  });
});
