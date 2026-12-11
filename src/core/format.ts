import { validMoney } from './validation.js';
const ZERO_DECIMAL_CURRENCIES = new Set(['JPY', 'KRW', 'VND']);

export function formatMoney(amountCents: number, currency: string = 'USD'): string {
  const code = currency.toUpperCase();
  const isNegative = amountCents < 0;
  const absCents = Math.abs(amountCents);
  const symbol = currencySymbol(code);

  if (ZERO_DECIMAL_CURRENCIES.has(code) && absCents % 100 === 0) {
    const whole = Math.round(absCents / 100);
    const formatted = whole.toLocaleString('en-US');
    return `${isNegative ? '-' : ''}${symbol}${formatted}`;
  }

  const amount = absCents / 100;
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${isNegative ? '-' : ''}${symbol}${formatted}`;
}

export function currencySymbol(currency: string): string {
  switch (currency.toUpperCase()) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'JPY':
      return '¥';
    case 'KRW':
      return '₩';
    default:
      return `${currency.toUpperCase()} `;
  }
}

export function parseAmountToCents(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) {
      throw new Error(`Invalid amount: ${input}`);
    }
    if (Math.abs(input * 100 - Math.round(input * 100)) > 0.000001)
      throw new Error('Amount supports at most two decimal places');
    return validMoney(Math.round(input * 100));
  }
  const cleaned = input.trim().replace(/^[$€£¥₩]\s*/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Invalid monetary amount: "${input}"`);
  }
  return validMoney(Math.round(Number(cleaned.replace(/,/g, '')) * 100));
}

export function formatShortDate(
  iso: string | null | undefined,
  timeZone: string = 'UTC',
): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  if (timeZone === 'UTC') return d.toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return y && m && day ? `${y}-${m}-${day}` : d.toISOString().slice(0, 10);
}

export function formatMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const names = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const name = names[month - 1];
  return name ? `${name} ${year}` : monthKey;
}

export function formatMonthDelta(currentCents: number, previousCents: number): string {
  if (previousCents === 0 && currentCents === 0) {
    return 'No change vs last month';
  }
  if (previousCents === 0) {
    return 'New spend vs last month';
  }
  const pct = Math.round(((currentCents - previousCents) / previousCents) * 100);
  if (pct === 0) {
    return '0% vs last month';
  }
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct}% vs last month`;
}
