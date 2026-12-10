import type { ApprovalRecord, LedgerConfig } from '../db/types.js';
import { formatMoney } from './format.js';

export interface NotificationDelivery {
  channel: 'telegram' | 'slack' | 'webhook';
  ok: boolean;
  statusCode?: number;
  error?: string;
}

export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string }
) => Promise<{ ok: boolean; status: number }>;

export interface SpendAlertPayload {
  event: 'spend_approval_requested' | 'spend_approval_blocked';
  approval: ApprovalRecord;
  monthSpentCents: number;
  monthlyCapCents: number | null;
}

export function formatAlertSummary(payload: SpendAlertPayload): string {
  const { approval, monthSpentCents, monthlyCapCents } = payload;
  const amount = formatMoney(approval.amountCents, approval.currency);
  const spent = formatMoney(monthSpentCents, approval.currency);
  const cap = monthlyCapCents !== null ? formatMoney(monthlyCapCents, approval.currency) : 'No cap';
  const heading =
    payload.event === 'spend_approval_blocked'
      ? `Spend blocked (${approval.refCode})`
      : `Spend approval needed (${approval.refCode})`;

  const lines = [
    heading,
    `Project: ${approval.projectName}`,
    `Vendor: ${approval.vendor}`,
    `Amount: ${amount} (${approval.billingCycle.replace('_', ' ')})`,
    `Reason: ${approval.description}`,
    `Month spend: ${spent} / ${cap}`,
  ];
  if (payload.event === 'spend_approval_requested') {
    lines.push(`CLI: aliasledger approve ${approval.refCode} | aliasledger deny ${approval.refCode}`);
  }
  return lines.join('\n');
}

export async function dispatchSpendNotification(
  config: LedgerConfig,
  payload: SpendAlertPayload,
  fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike
): Promise<NotificationDelivery[]> {
  const deliveries: NotificationDelivery[] = [];
  const text = formatAlertSummary(payload);

  if (config.telegramBotToken && config.telegramChatId) {
    const url = `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`;
    try {
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.telegramChatId,
          text,
          disable_web_page_preview: true,
        }),
      });
      deliveries.push({ channel: 'telegram', ok: res.ok, statusCode: res.status });
    } catch (error) {
      deliveries.push({
        channel: 'telegram',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (config.slackWebhookUrl) {
    try {
      const res = await fetchFn(config.slackWebhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      deliveries.push({ channel: 'slack', ok: res.ok, statusCode: res.status });
    } catch (error) {
      deliveries.push({
        channel: 'slack',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (config.webhookUrl) {
    try {
      const res = await fetchFn(config.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aliasledger-event': payload.event,
        },
        body: JSON.stringify({
          event: payload.event,
          approval: payload.approval,
          monthSpentCents: payload.monthSpentCents,
          monthlyCapCents: payload.monthlyCapCents,
          summary: text,
          sentAt: new Date().toISOString(),
        }),
      });
      deliveries.push({ channel: 'webhook', ok: res.ok, statusCode: res.status });
    } catch (error) {
      deliveries.push({
        channel: 'webhook',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return deliveries;
}
