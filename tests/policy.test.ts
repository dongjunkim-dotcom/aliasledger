import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../src/core/notifier.js';
import { evaluateSpendApproval } from '../src/core/policy.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';

const tempDirs: string[] = [];

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-policy-test-'));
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

describe('spend approval policy engine', () => {
  it('auto-approves under threshold, queues above threshold, blocks over monthly cap, and dispatches webhooks', async () => {
    const { conn, repo } = createTempRepo();
    const webhookCalls: Array<{ url: string; body: string }> = [];
    const mockFetch: FetchLike = async (url, init) => {
      webhookCalls.push({ url, body: init?.body ?? '' });
      return { ok: true, status: 200 };
    };

    try {
      repo.setConfig({
        webhookUrl: 'https://hooks.example.test/spend',
        slackWebhookUrl: 'https://hooks.slack.test/services/abc',
        telegramBotToken: 'bot-token-123',
        telegramChatId: '4242',
      });

      repo.setPolicy({
        projectName: 'tilltest',
        monthlyCapCents: 10000,
        autoApproveUnderCents: 1500,
        currency: 'USD',
        requireApprovalForTrials: true,
        approvalTtlMinutes: 30,
      });

      const now = new Date('2026-12-10T12:00:00.000Z');
      const project = repo.ensureProject('tilltest');

      // Seed $60.00 existing spend this month
      repo.createReceipt({
        projectId: project.id,
        vendor: 'Fly.io',
        amountCents: 6000,
        currency: 'USD',
        billingCycle: 'monthly',
        chargedAt: '2026-12-02T10:00:00.000Z',
        source: 'manual',
      });

      // 1. $12.00 is under $15.00 auto-approve threshold and under $100.00 cap
      const autoRes = await evaluateSpendApproval(
        repo,
        {
          project: 'tilltest',
          vendor: 'Cloudflare',
          description: 'Workers Paid plan',
          amountCents: 1200,
          billingCycle: 'monthly',
        },
        { fetchFn: mockFetch, now },
      );
      expect(autoRes.autoApproved).toBe(true);
      expect(autoRes.approval.status).toBe('approved');
      expect(autoRes.approval.decisionMode).toBe('auto');
      expect(webhookCalls).toHaveLength(0);

      // 2. $0.00 trial still requires human approval when requireApprovalForTrials is true
      const trialRes = await evaluateSpendApproval(
        repo,
        {
          project: 'tilltest',
          vendor: 'Sentry',
          description: '14-day team trial',
          amountCents: 0,
          billingCycle: 'trial',
          trialDays: 14,
        },
        { fetchFn: mockFetch, now },
      );
      expect(trialRes.requiresHumanApproval).toBe(true);
      expect(trialRes.approval.status).toBe('pending');
      expect(trialRes.notifications).toHaveLength(3);
      expect(trialRes.notifications.every((n) => n.ok)).toBe(true);
      expect(webhookCalls).toHaveLength(3);

      // Approve the pending trial manually
      const approved = repo.decideApproval(trialRes.approval.refCode, 'approved', {
        reason: 'Approved for staging error check',
        nowIso: now.toISOString(),
      });
      expect(approved.status).toBe('approved');
      expect(approved.decisionMode).toBe('manual');

      // 3. $50.00 exceeds $100.00 monthly cap ($60 + $50 = $110) -> auto-blocked
      const blockedRes = await evaluateSpendApproval(
        repo,
        {
          project: 'tilltest',
          vendor: 'Anthropic',
          description: 'API credit top-up',
          amountCents: 5000,
        },
        { fetchFn: mockFetch, now },
      );
      expect(blockedRes.blockedByCap).toBe(true);
      expect(blockedRes.approval.status).toBe('denied');
      expect(blockedRes.approval.decisionMode).toBe('auto');
      expect(blockedRes.approval.decisionReason).toContain('exceeds monthly cap');
      expect(blockedRes.notifications).toHaveLength(3);

      // 4. Pending request expires when TTL passes
      const pendingRes = await evaluateSpendApproval(
        repo,
        {
          project: 'tilltest',
          vendor: 'Resend',
          description: 'Upgrade to Pro tier',
          amountCents: 2000,
        },
        { fetchFn: mockFetch, now },
      );
      expect(pendingRes.approval.status).toBe('pending');

      const expiredCount = repo.expireStaleApprovals('2026-12-10T13:00:00.000Z');
      expect(expiredCount).toBe(1);
      const afterExpire = repo.getApprovalByIdOrRef(pendingRes.approval.refCode);
      expect(afterExpire?.status).toBe('expired');
    } finally {
      conn.close();
    }
  });
});
