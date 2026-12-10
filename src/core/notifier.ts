import type { ApprovalRecord, LedgerConfig } from '../db/types.js';
import { httpUrl } from './validation.js';
import { formatMoney } from './format.js';

export interface NotificationDelivery {
  channel: 'telegram' | 'slack' | 'webhook';
  ok: boolean;
  statusCode?: number;
  error?: string;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    redirect?: 'error';
  },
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
    lines.push(
      `CLI: aliasledger approve ${approval.refCode} | aliasledger deny ${approval.refCode}`,
    );
  }
  return lines.join('\n');
}

export async function dispatchSpendNotification(
  config: LedgerConfig,
  payload: SpendAlertPayload,
  fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike,
): Promise<NotificationDelivery[]> {
  const text = formatAlertSummary(payload);
  const requests: Array<{ channel: NotificationDelivery['channel']; url: string; body: unknown }> =
    [];
  if (config.telegramBotToken && config.telegramChatId)
    requests.push({
      channel: 'telegram',
      url:
        'https://api.telegram.org/bot' +
        encodeURIComponent(config.telegramBotToken) +
        '/sendMessage',
      body: { chat_id: config.telegramChatId, text, disable_web_page_preview: true },
    });
  if (config.slackWebhookUrl)
    requests.push({ channel: 'slack', url: config.slackWebhookUrl, body: { text } });
  if (config.webhookUrl)
    requests.push({
      channel: 'webhook',
      url: config.webhookUrl,
      body: { ...payload, summary: text, sentAt: new Date().toISOString() },
    });
  return Promise.all(
    requests.map(async ({ channel, url, body }): Promise<NotificationDelivery> => {
      try {
        const res = await fetchFn(httpUrl(url, true), {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
          headers: { 'content-type': 'application/json', 'x-aliasledger-event': payload.event },
          body: JSON.stringify(body),
        });
        return { channel, ok: res.ok, statusCode: res.status };
      } catch {
        return { channel, ok: false, error: 'Notification delivery failed or timed out' };
      }
    }),
  );
}
