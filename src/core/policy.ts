import { currentMonthKey, LedgerRepository } from '../db/repository.js';
import type { ApprovalRecord, BillingCycle, PolicyRecord } from '../db/types.js';
import { formatMoney } from './format.js';
import {
  dispatchSpendNotification,
  type FetchLike,
  type NotificationDelivery,
} from './notifier.js';
import { InputError, validCurrency, validMoney } from './validation.js';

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
  reservedCents: number;
  projectedMonthSpentCents: number;
  blockedByCap: boolean;
  autoApproved: boolean;
  requiresHumanApproval: boolean;
  notifications: NotificationDelivery[];
}

export async function evaluateSpendApproval(
  repo: LedgerRepository,
  input: SpendApprovalRequestInput,
  options?: { fetchFn?: FetchLike; now?: Date },
): Promise<SpendApprovalEvaluation> {
  const now = options?.now ?? new Date();
  const result = repo.transaction(() => {
    repo.expireStaleApprovals(now.toISOString());
    validMoney(input.amountCents);
    if (
      input.trialDays !== undefined &&
      (!Number.isInteger(input.trialDays) || input.trialDays < 1 || input.trialDays > 365)
    ) {
      throw new InputError('Trial days must be an integer from 1 to 365');
    }
    const project = repo.ensureProject(input.project);
    const policy = repo.getEffectivePolicy(project.id);
    const currency = validCurrency(input.currency ?? policy.currency);
    if (currency !== policy.currency)
      throw new InputError(
        'Request currency ' +
          currency +
          ' does not match policy currency ' +
          policy.currency +
          '; configure a matching project policy',
      );
    if (input.aliasAddress) {
      const alias = repo.findAliasByAddress(input.aliasAddress);
      if (!alias || alias.projectId !== project.id || alias.status !== 'active')
        throw new InputError('Alias must be active and belong to the request project');
    }
    const tz = repo.getConfig().timezone;
    const month = currentMonthKey(now, tz);
    const monthSpentCents = repo.getProjectMonthSpendCents(project.id, month, currency, tz);
    const committed = repo.getProjectMonthCommitmentCents(project.id, month, currency, 0, tz);
    const projectedMonthSpentCents = committed + input.amountCents;
    const isTrial = input.billingCycle === 'trial' || input.trialDays !== undefined;
    const blockedByCap =
      policy.monthlyCapCents !== null && projectedMonthSpentCents > policy.monthlyCapCents;
    const autoApproved =
      !blockedByCap &&
      !(isTrial && policy.requireApprovalForTrials) &&
      policy.autoApproveUnderCents > 0 &&
      input.amountCents <= policy.autoApproveUnderCents;
    const requiresHumanApproval = !blockedByCap && !autoApproved;
    const reason = blockedByCap
      ? 'Blocked: exceeds monthly cap of ' +
        formatMoney(policy.monthlyCapCents!, currency) +
        ' (paid and reserved ' +
        formatMoney(committed, currency) +
        ', requested ' +
        formatMoney(input.amountCents, currency) +
        ')'
      : autoApproved
        ? 'Auto-approved at or below ' +
          formatMoney(policy.autoApproveUnderCents, currency) +
          ' threshold'
        : isTrial && policy.requireApprovalForTrials
          ? 'Trial conversion requires explicit owner approval'
          : 'Exceeds auto-approve threshold of ' +
            formatMoney(policy.autoApproveUnderCents, currency);
    const approval = repo.createApproval({
      projectId: project.id,
      vendor: input.vendor,
      description: input.description,
      amountCents: input.amountCents,
      currency,
      billingCycle: isTrial ? 'trial' : (input.billingCycle ?? 'one_time'),
      trialDays: input.trialDays,
      status: blockedByCap ? 'denied' : autoApproved ? 'approved' : 'pending',
      decisionMode: requiresHumanApproval ? null : 'auto',
      decisionReason: reason,
      decidedBy: requiresHumanApproval ? null : 'policy-engine',
      requestedBy: input.requestedBy ?? 'agent',
      aliasAddress: input.aliasAddress,
      metadata: input.metadata,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + policy.approvalTtlMinutes * 60_000).toISOString(),
      decidedAt: requiresHumanApproval ? null : now.toISOString(),
    });
    return {
      approval,
      policy,
      monthSpentCents,
      reservedCents: committed - monthSpentCents,
      projectedMonthSpentCents,
      blockedByCap,
      autoApproved,
      requiresHumanApproval,
    };
  });
  // Deliver after COMMIT so network calls cannot hold a database lock or undo a decision.
  const notifications = result.autoApproved
    ? []
    : await dispatchSpendNotification(
        repo.getConfig(),
        {
          event: result.blockedByCap ? 'spend_approval_blocked' : 'spend_approval_requested',
          approval: result.approval,
          monthSpentCents: result.monthSpentCents,
          monthlyCapCents: result.policy.monthlyCapCents,
        },
        options?.fetchFn,
      );
  return { ...result, notifications };
}
