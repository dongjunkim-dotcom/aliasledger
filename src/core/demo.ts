import fs from 'node:fs';
import path from 'node:path';
import type { LedgerConnection } from '../db/connection.js';
import { currentMonthKey, LedgerRepository, previousMonthKey } from '../db/repository.js';
import { issueAlias } from './alias.js';

export interface DemoSeedSummary {
  dataDir: string;
  projects: number;
  aliases: number;
  policies: number;
  approvals: number;
  receipts: number;
  otps: number;
}

function isoDaysOffset(base: Date, days: number, hourUtc: number = 14): string {
  const d = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  d.setUTCHours(hourUtc, 15, 0, 0);
  return d.toISOString();
}

function isoInMonth(monthKey: string, day: number, hourUtc: number = 15): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const safeDay = Math.min(Math.max(1, day), maxDay);
  return new Date(Date.UTC(year, month - 1, safeDay, hourUtc, 20, 0)).toISOString();
}

export function seedDemoData(conn: LedgerConnection, now: Date = new Date()): DemoSeedSummary {
  const repo = new LedgerRepository(conn.db);
  if (repo.listProjects().length || repo.listPolicies().length)
    throw new Error('Demo requires an empty ledger; choose a new data directory');
  const tz = repo.getConfig().timezone;
  const thisMonth = currentMonthKey(now, tz);
  const lastMonth = previousMonthKey(thisMonth);

  repo.setConfig({
    aliasMode: 'domain',
    baseEmail: 'ops@example.com',
    customDomain: 'alias.example.com',
    defaultCurrency: 'USD',
  });

  const tilltest = repo.ensureProject('tilltest', 'POS receipt parser and QA harness');
  const northstar = repo.ensureProject('northstar', 'DNS and TLS certificate monitor');
  const briefmark = repo.ensureProject('briefmark', 'Plain-text invoice builder');

  // Policies
  repo.setPolicy({
    projectName: null,
    monthlyCapCents: 35000,
    autoApproveUnderCents: 1500,
    currency: 'USD',
    requireApprovalForTrials: true,
    approvalTtlMinutes: 90,
  });
  repo.setPolicy({
    projectName: 'tilltest',
    monthlyCapCents: 20000,
    autoApproveUnderCents: 2000,
    currency: 'USD',
    requireApprovalForTrials: true,
    approvalTtlMinutes: 60,
  });
  repo.setPolicy({
    projectName: 'northstar',
    monthlyCapCents: 12000,
    autoApproveUnderCents: 1000,
    currency: 'USD',
    requireApprovalForTrials: true,
    approvalTtlMinutes: 60,
  });
  repo.setPolicy({
    projectName: 'briefmark',
    monthlyCapCents: 8000,
    autoApproveUnderCents: 1000,
    currency: 'USD',
    requireApprovalForTrials: true,
    approvalTtlMinutes: 60,
  });

  // Aliases
  const aFly = issueAlias(repo, {
    project: 'tilltest',
    vendor: 'Fly.io',
    purpose: 'Compute and managed Postgres hosting',
  }).alias;
  const aResend = issueAlias(repo, {
    project: 'tilltest',
    vendor: 'Resend',
    purpose: 'Transactional receipt delivery',
  }).alias;
  const aNamecheap = issueAlias(repo, {
    project: 'tilltest',
    vendor: 'Namecheap',
    purpose: 'Domain registration',
  }).alias;
  const aCloudflare = issueAlias(repo, {
    project: 'northstar',
    vendor: 'Cloudflare',
    purpose: 'DNS routing and edge workers',
  }).alias;
  const aPostmark = issueAlias(repo, {
    project: 'northstar',
    vendor: 'Postmark',
    purpose: 'Downtime alert emails',
  }).alias;
  const aSentry = issueAlias(repo, {
    project: 'northstar',
    vendor: 'Sentry',
    purpose: 'Runtime error monitoring',
  }).alias;
  const aLinear = issueAlias(repo, {
    project: 'briefmark',
    vendor: 'Linear',
    purpose: 'Issue tracking trial',
  }).alias;
  const aLegacy = issueAlias(repo, {
    project: 'briefmark',
    vendor: 'Mailgun',
    purpose: 'Deprecated SMTP sandbox',
  }).alias;
  repo.revokeAlias(aLegacy.id);

  // Sample attachment file for export test
  const sampleInvoicePath = path.join(conn.attachmentsDir, 'fly-invoice-2026.txt');
  fs.writeFileSync(
    sampleInvoicePath,
    `Fly.io Invoice #FLY-88412\nAccount: ${aFly.address}\nPlan: Shared-CPU + Volume\nTotal Paid: $38.40 USD\n`,
    'utf8',
  );

  // Current month receipts
  repo.createReceipt({
    projectId: tilltest.id,
    aliasId: aFly.id,
    vendor: 'Fly.io',
    description: 'Production app machines and 10GB volume',
    amountCents: 3840,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(thisMonth, 2),
    renewalAt: isoDaysOffset(now, 11),
    cancelUrl: 'https://fly.io/dashboard/billing',
    invoiceNumber: 'FLY-88412',
    source: 'email',
    dedupeHash: 'demo-rcpt-fly-curr',
    attachmentPath: sampleInvoicePath,
  });

  repo.createReceipt({
    projectId: tilltest.id,
    aliasId: aResend.id,
    vendor: 'Resend',
    description: 'Pro email sending tier (50k messages)',
    amountCents: 2000,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(thisMonth, 4),
    renewalAt: isoDaysOffset(now, 14),
    cancelUrl: 'https://resend.com/settings/billing',
    invoiceNumber: 'RS-40219',
    source: 'email',
    dedupeHash: 'demo-rcpt-resend-curr',
  });

  repo.createReceipt({
    projectId: tilltest.id,
    aliasId: aNamecheap.id,
    vendor: 'Anthropic',
    description: 'API credit top-up for QA extraction suite',
    amountCents: 7500,
    currency: 'USD',
    billingCycle: 'one_time',
    chargedAt: isoInMonth(thisMonth, 6),
    invoiceNumber: 'ANT-91042',
    source: 'manual',
    dedupeHash: 'demo-rcpt-anthropic-curr',
  });

  repo.createReceipt({
    projectId: northstar.id,
    aliasId: aCloudflare.id,
    vendor: 'Cloudflare',
    description: 'Workers Paid plan',
    amountCents: 500,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(thisMonth, 1),
    renewalAt: isoDaysOffset(now, 19),
    cancelUrl: 'https://dash.cloudflare.com/billing',
    invoiceNumber: 'CF-77102',
    source: 'email',
    dedupeHash: 'demo-rcpt-cf-curr',
  });

  repo.createReceipt({
    projectId: northstar.id,
    aliasId: aPostmark.id,
    vendor: 'Postmark',
    description: '10k alert email bundle',
    amountCents: 1500,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(thisMonth, 3),
    renewalAt: isoDaysOffset(now, 6),
    cancelUrl: 'https://account.postmarkapp.com/billing',
    invoiceNumber: 'PM-55310',
    source: 'email',
    dedupeHash: 'demo-rcpt-postmark-curr',
  });

  repo.createReceipt({
    projectId: northstar.id,
    aliasId: aSentry.id,
    vendor: 'Sentry',
    description: 'Team plan 14-day trial (auto-converts at $26.00/mo)',
    amountCents: 2600,
    currency: 'USD',
    billingCycle: 'trial',
    chargedAt: isoInMonth(thisMonth, 5),
    trialEndsAt: isoDaysOffset(now, 2),
    cancelUrl: 'https://sentry.io/settings/billing/subscription/',
    invoiceNumber: 'SNT-TRIAL-09',
    source: 'email',
    dedupeHash: 'demo-rcpt-sentry-trial',
  });

  repo.createReceipt({
    projectId: briefmark.id,
    aliasId: aLinear.id,
    vendor: 'Linear',
    description: 'Standard workspace trial (converts at $16.00/mo)',
    amountCents: 1600,
    currency: 'USD',
    billingCycle: 'trial',
    chargedAt: isoInMonth(thisMonth, 7),
    trialEndsAt: isoDaysOffset(now, 5),
    cancelUrl: 'https://linear.app/settings/billing',
    invoiceNumber: 'LIN-TRIAL-14',
    source: 'email',
    dedupeHash: 'demo-rcpt-linear-trial',
  });

  // Previous month receipts (so MoM deltas are genuine)
  repo.createReceipt({
    projectId: tilltest.id,
    aliasId: aFly.id,
    vendor: 'Fly.io',
    description: 'Production app machines and 10GB volume',
    amountCents: 3620,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(lastMonth, 2),
    invoiceNumber: 'FLY-86104',
    source: 'email',
    dedupeHash: 'demo-rcpt-fly-prev',
  });
  repo.createReceipt({
    projectId: tilltest.id,
    aliasId: aResend.id,
    vendor: 'Resend',
    description: 'Pro email sending tier',
    amountCents: 2000,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(lastMonth, 4),
    invoiceNumber: 'RS-38811',
    source: 'email',
    dedupeHash: 'demo-rcpt-resend-prev',
  });
  repo.createReceipt({
    projectId: tilltest.id,
    vendor: 'Anthropic',
    description: 'API credit top-up',
    amountCents: 5000,
    currency: 'USD',
    billingCycle: 'one_time',
    chargedAt: isoInMonth(lastMonth, 12),
    invoiceNumber: 'ANT-88120',
    source: 'manual',
    dedupeHash: 'demo-rcpt-anthropic-prev',
  });
  repo.createReceipt({
    projectId: northstar.id,
    aliasId: aPostmark.id,
    vendor: 'Postmark',
    description: '10k alert email bundle',
    amountCents: 1500,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(lastMonth, 3),
    invoiceNumber: 'PM-53901',
    source: 'email',
    dedupeHash: 'demo-rcpt-postmark-prev',
  });
  repo.createReceipt({
    projectId: northstar.id,
    aliasId: aCloudflare.id,
    vendor: 'Cloudflare',
    description: 'Workers Paid plan',
    amountCents: 500,
    currency: 'USD',
    billingCycle: 'monthly',
    chargedAt: isoInMonth(lastMonth, 1),
    invoiceNumber: 'CF-74810',
    source: 'email',
    dedupeHash: 'demo-rcpt-cf-prev',
  });

  // Approvals (seed only if approvals table is empty so repeated demo calls stay clean)
  if (repo.listApprovals({ status: 'all' }).length === 0) {
    repo.createApproval({
      projectId: tilltest.id,
      vendor: 'Fly.io',
      description: 'Upgrade staging Postgres instance from shared-1x to performance-2x',
      amountCents: 4200,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'pending',
      decisionReason: 'Exceeds auto-approve threshold of $20.00',
      requestedBy: 'claude-code',
      aliasAddress: aFly.address,
      createdAt: new Date(now.getTime() - 12 * 60 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() + 48 * 60 * 1000).toISOString(),
    });

    repo.createApproval({
      projectId: tilltest.id,
      vendor: 'Namecheap',
      description: 'Register domain tilltest.dev with WHOIS privacy for 1 year',
      amountCents: 1498,
      currency: 'USD',
      billingCycle: 'yearly',
      status: 'pending',
      decisionReason: 'Manual review requested for new domain purchase',
      requestedBy: 'codex-agent',
      aliasAddress: aNamecheap.address,
      createdAt: new Date(now.getTime() - 4 * 60 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() + 56 * 60 * 1000).toISOString(),
    });

    repo.createApproval({
      projectId: northstar.id,
      vendor: 'Cloudflare',
      description: 'Enable R2 storage bucket overage buffer',
      amountCents: 800,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'approved',
      decisionMode: 'auto',
      decisionReason: 'Auto-approved under $10.00 threshold',
      decidedBy: 'policy-engine',
      requestedBy: 'cursor-agent',
      aliasAddress: aCloudflare.address,
      createdAt: new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
      decidedAt: new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(),
    });

    repo.createApproval({
      projectId: briefmark.id,
      vendor: 'Vercel',
      description: 'Pro team seat upgrade with 3 add-on seats',
      amountCents: 8400,
      currency: 'USD',
      billingCycle: 'monthly',
      status: 'denied',
      decisionMode: 'auto',
      decisionReason: 'Blocked: exceeds monthly cap of $80.00 (spent $16.00, requested $84.00)',
      decidedBy: 'policy-engine',
      requestedBy: 'openclaw-agent',
      createdAt: new Date(now.getTime() - 18 * 60 * 60 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() - 17 * 60 * 60 * 1000).toISOString(),
      decidedAt: new Date(now.getTime() - 18 * 60 * 60 * 1000).toISOString(),
    });
  }

  // Recent OTP
  repo.createOtp({
    projectId: tilltest.id,
    aliasId: aResend.id,
    vendor: 'Resend',
    code: '492817',
    subject: 'Your Resend verification code',
    sender: 'no-reply@resend.com',
    receivedAt: new Date(now.getTime() - 7 * 60 * 1000).toISOString(),
    expiresAt: new Date(now.getTime() + 8 * 60 * 1000).toISOString(),
    dedupeHash: 'demo-otp-resend-1',
  });

  return {
    dataDir: conn.dataDir,
    projects: repo.listProjects().length,
    aliases: repo.listAliases({ status: 'all' }).length,
    policies: repo.listPolicies().length,
    approvals: repo.listApprovals({ status: 'all' }).length,
    receipts: repo.listReceipts().length,
    otps: repo.listRecentOtps(20).length,
  };
}
