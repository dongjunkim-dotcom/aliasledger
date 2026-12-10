import { currentMonthKey, LedgerRepository } from '../db/repository.js';
import type { ApprovalRecord, BillingCycle, PolicyRecord } from '../db/types.js';
import { formatMoney } from './format.js';
import {
  dispatchSpendNotification,
  type FetchLike,
  type NotificationDelivery,
} from './notifier.js';

export interface SpendApprovalRequestInput {
  project: string;
  vendor: string;
  description: string;
  amountCents: number;
  currency?: string;
  billingCycle?: BillingCycle;
  trialDays?: number;
  requestedBy?: string;
  aliasAddress?: string;
  metadata?: Record<string, unknown>;
}

export interface SpendApprovalEvaluation {
  approval: ApprovalRecord;
  policy: PolicyRecord;
  monthSpentCents: number;
  projectedMonthSpentCents: number;
  blockedByCap: boolean;
  autoApproved: boolean;
  requiresHumanApproval: boolean;
  notifications: NotificationDelivery[];
}

export async function evaluateSpendApproval(
  repo: LedgerRepository,
  input: SpendApprovalRequestInput,
  options?: { fetchFn?: FetchLike; now?: Date }
): Promise<SpendApprovalEvaluation> {
  const now = options?.now ?? new Date();
  repo.expireStaleApprovals(now.toISOString());

  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) {
    throw new Error('amountCents must be a non-negative integer');
  }

  const project = repo.ensureProject(input.project);
  const policy = repo.getEffectivePolicy(project.id);
  const currency = (input.currency ?? policy.currency ?? 'USD').toUpperCase();
  const billingCycle: BillingCycle = input.billingCycle ?? 'one_time';
  const month = currentMonthKey(now);
  const monthSpentCents = repo.getProjectMonthSpendCents(project.id, month);
  const projectedMonthSpentCents = monthSpentCents + input.amountCents;

  const expiresAt = new Date(
    now.getTime() + Math.max(1, policy.approvalTtlMinutes) * 60 * 1000
  ).toISOString();

  const isTrial = billingCycle === 'trial' || (input.trialDays !== undefined && input.trialDays > 0);
  const exceedsMonthlyCap =
    policy.monthlyCapCents !== null &&
    policy.monthlyCapCents >= 0 &&
    projectedMonthSpentCents > policy.monthlyCapCents;

  const qualifiesAutoApprove =
    !exceedsMonthlyCap &&
    !(isTrial && policy.requireApprovalForTrials) &&
    policy.autoApproveUnderCents > 0 &&
    input.amountCents <= policy.autoApproveUnderCents;

  let approval: ApprovalRecord;
  let blockedByCap = false;
  let autoApproved = false;
  let requiresHumanApproval = false;
  let notifications: NotificationDelivery[] = [];

  if (exceedsMonthlyCap) {
    blockedByCap = true;
    const reason = `Blocked: exceeds monthly cap of ${formatMoney(policy.monthlyCapCents!, currency)} (spent ${formatMoney(monthSpentCents, currency)}, requested ${formatMoney(input.amountCents, currency)})`;
    approval = repo.createApproval({
      projectId: project.id,
      vendor: input.vendor,
      description: input.description,
      amountCents: input.amountCents,
      currency,
      billingCycle,
      trialDays: input.trialDays ?? null,
      status: 'denied',
      decisionMode: 'auto',
      decisionReason: reason,
      decidedBy: 'policy-engine',
      requestedBy: input.requestedBy ?? 'agent',
      aliasAddress: input.aliasAddress ?? null,
      metadata: input.metadata ?? null,
      createdAt: now.toISOString(),
      expiresAt,
      decidedAt: now.toISOString(),
    });

    notifications = await dispatchSpendNotification(
      repo.getConfig(),
      {
        event: 'spend_approval_blocked',
        approval,
        monthSpentCents,
        monthlyCapCents: policy.monthlyCapCents,
      },
      options?.fetchFn
    );
  } else if (qualifiesAutoApprove) {
    autoApproved = true;
    const reason = `Auto-approved under ${formatMoney(policy.autoApproveUnderCents, currency)} threshold`;
    approval = repo.createApproval({
      projectId: project.id,
      vendor: input.vendor,
      description: input.description,
      amountCents: input.amountCents,
      currency,
      billingCycle,
      trialDays: input.trialDays ?? null,
      status: 'approved',
      decisionMode: 'auto',
      decisionReason: reason,
      decidedBy: 'policy-engine',
      requestedBy: input.requestedBy ?? 'agent',
      aliasAddress: input.aliasAddress ?? null,
      metadata: input.metadata ?? null,
      createdAt: now.toISOString(),
      expiresAt,
      decidedAt: now.toISOString(),
    });
  } else {
    requiresHumanApproval = true;
    const pendingReason = isTrial && policy.requireApprovalForTrials
      ? 'Trial conversion requires explicit owner approval'
      : `Exceeds auto-approve threshold of ${formatMoney(policy.autoApproveUnderCents, currency)}`;
    approval = repo.createApproval({
      projectId: project.id,
      vendor: input.vendor,
      description: input.description,
      amountCents: input.amountCents,
      currency,
      billingCycle,
      trialDays: input.trialDays ?? null,
      status: 'pending',
      decisionMode: null,
      decisionReason: pendingReason,
      decidedBy: null,
      requestedBy: input.requestedBy ?? 'agent',
      aliasAddress: input.aliasAddress ?? null,
      metadata: input.metadata ?? null,
      createdAt: now.toISOString(),
      expiresAt,
      decidedAt: null,
    });

    notifications = await dispatchSpendNotification(
      repo.getConfig(),
      {
        event: 'spend_approval_requested',
        approval,
        monthSpentCents,
        monthlyCapCents: policy.monthlyCapCents,
      },
      options?.fetchFn
    );
  }

  return {
    approval,
    policy,
    monthSpentCents,
    projectedMonthSpentCents,
    blockedByCap,
    autoApproved,
    requiresHumanApproval,
    notifications,
  };
}
