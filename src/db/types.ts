export type AliasMode = 'plus' | 'domain';
export type AliasStatus = 'active' | 'revoked';
export type BillingCycle = 'one_time' | 'monthly' | 'yearly' | 'trial';
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';
export type DecisionMode = 'manual' | 'auto';
export type ReceiptSource = 'manual' | 'email' | 'webhook';

export interface LedgerConfig {
  aliasMode: AliasMode;
  baseEmail: string | null;
  customDomain: string | null;
  defaultCurrency: string;
  timezone: string;
  settlementTolerancePercent: number;
  webhookUrl: string | null;
  telegramBotToken: string | null;
  telegramChatId: string | null;
  slackWebhookUrl: string | null;
}

export interface ProjectRecord {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AliasRecord {
  id: number;
  projectId: number;
  projectName: string;
  projectSlug: string;
  vendor: string;
  vendorSlug: string;
  address: string;
  mode: AliasMode;
  status: AliasStatus;
  purpose: string | null;
  notes: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface PolicyRecord {
  id: number;
  projectId: number | null;
  projectName: string | null;
  monthlyCapCents: number | null;
  autoApproveUnderCents: number;
  currency: string;
  requireApprovalForTrials: boolean;
  approvalTtlMinutes: number;
  updatedAt: string;
}

export interface ApprovalRecord {
  id: number;
  refCode: string;
  projectId: number;
  projectName: string;
  vendor: string;
  description: string;
  amountCents: number;
  currency: string;
  billingCycle: BillingCycle;
  trialDays: number | null;
  status: ApprovalStatus;
  decisionMode: DecisionMode | null;
  decisionReason: string | null;
  decidedBy: string | null;
  requestedBy: string | null;
  aliasAddress: string | null;
  metadataJson: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  settledAt: string | null;
}

export interface ReceiptRecord {
  id: number;
  projectId: number;
  projectName: string;
  aliasId: number | null;
  aliasAddress: string | null;
  vendor: string;
  description: string | null;
  amountCents: number;
  currency: string;
  billingCycle: BillingCycle;
  chargedAt: string;
  renewalAt: string | null;
  trialEndsAt: string | null;
  cancelUrl: string | null;
  invoiceNumber: string | null;
  source: ReceiptSource;
  approvalId: number | null;
  dedupeHash: string;
  attachmentPath: string | null;
  rawExcerpt: string | null;
  createdAt: string;
}

export interface OtpRecord {
  id: number;
  projectId: number | null;
  projectName: string | null;
  aliasId: number | null;
  aliasAddress: string | null;
  vendor: string;
  code: string;
  subject: string | null;
  sender: string | null;
  receivedAt: string;
  expiresAt: string | null;
  consumedAt: string | null;
  dedupeHash: string;
}

export interface ProjectSpendSummary {
  projectId: number;
  projectName: string;
  projectSlug: string;
  spentCents: number;
  previousMonthSpentCents: number;
  monthlyCapCents: number | null;
  remainingCapCents: number | null;
  reservedCents: number;
  utilizationPercent: number | null;
  receiptCount: number;
  pendingCount: number;
  pendingAmountCents: number;
  currency: string;
}

export interface SpendSummaryResult {
  month: string;
  previousMonth: string;
  timezone: string;
  currency: string | null;
  totalSpentCents: number | null;
  previousMonthTotalSpentCents: number | null;
  totalMonthlyCapCents: number | null;
  receiptCount: number;
  pendingCount: number;
  pendingAmountCents: number | null;
  reservedCents: number | null;
  byCurrency: Array<{
    currency: string;
    totalSpentCents: number;
    previousMonthTotalSpentCents: number;
    totalMonthlyCapCents: number | null;
    pendingAmountCents: number;
    reservedCents: number;
  }>;
  byProject: ProjectSpendSummary[];
  byVendor: Array<{
    vendor: string;
    spentCents: number;
    receiptCount: number;
    currency: string;
  }>;
}

export interface UpcomingRenewal {
  receiptId: number;
  projectId: number;
  projectName: string;
  vendor: string;
  description: string | null;
  amountCents: number;
  currency: string;
  billingCycle: BillingCycle;
  eventType: 'trial_end' | 'renewal';
  eventDate: string;
  daysUntil: number;
  cancelUrl: string | null;
  aliasAddress: string | null;
}
