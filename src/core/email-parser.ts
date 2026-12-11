import crypto from 'node:crypto';
import type { LedgerRepository } from '../db/repository.js';
import type { BillingCycle, OtpRecord, ReceiptRecord, ReceiptSource } from '../db/types.js';
import { z } from 'zod';
import { InputError, MAX_EMAIL_BYTES, validDate, validMoney } from './validation.js';

export interface StructuredEmailInput {
  from?: string;
  to?: string;
  subject?: string;
  date?: string;
  messageId?: string;
  text?: string;
  html?: string;
}

export interface ParsedEmailResult {
  from: string;
  to: string;
  subject: string;
  dateIso: string;
  messageId: string | null;
  vendor: string;
  otpCode: string | null;
  amountCents: number | null;
  currency: string;
  billingCycle: BillingCycle;
  invoiceNumber: string | null;
  renewalAt: string | null;
  trialEndsAt: string | null;
  cancelUrl: string | null;
  dedupeHash: string;
  excerpt: string;
}

export interface IngestEmailResult {
  parsed: ParsedEmailResult;
  receipt: ReceiptRecord | null;
  receiptDeduplicated: boolean;
  otp: OtpRecord | null;
  otpDeduplicated: boolean;
  resolvedProject: string | null;
  resolvedAlias: string | null;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function parseHeaders(raw: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of raw.replace(/\n[ \t]+/g, ' ').split('\n')) {
    const colon = line.indexOf(':');
    if (colon > 0 && !headers.has(line.slice(0, colon).toLowerCase()))
      headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

function decodeTransfer(content: string, encoding: string, charset = 'utf-8'): string {
  let bytes: Buffer;
  if (encoding.toLowerCase() === 'base64')
    bytes = Buffer.from(content.replace(/\s/g, ''), 'base64');
  else if (encoding.toLowerCase() === 'quoted-printable') {
    const unfolded = content.replace(/=\r?\n/g, '');
    const values: number[] = [];
    for (let i = 0; i < unfolded.length; i++) {
      if (unfolded[i] === '=' && /^[\da-f]{2}$/i.test(unfolded.slice(i + 1, i + 3))) {
        values.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
        i += 2;
      } else values.push(...Buffer.from(unfolded[i]!, 'utf8'));
    }
    bytes = Buffer.from(values);
  } else return content;
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    throw new InputError('Unsupported email character set');
  }
}

function decodeHeader(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1')
    .replace(
      /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi,
      (_, charset: string, type: string, encoded: string) =>
        decodeTransfer(
          type.toLowerCase() === 'q' ? encoded.replace(/_/g, ' ') : encoded,
          type.toLowerCase() === 'q' ? 'quoted-printable' : 'base64',
          charset,
        ),
    );
}

export function parseRawEml(raw: string): StructuredEmailInput {
  if (Buffer.byteLength(raw) > MAX_EMAIL_BYTES) throw new InputError('Email exceeds 1 MiB');
  const normalized = raw.replace(/\r\n/g, '\n');
  const split = normalized.indexOf('\n\n');
  const root = parseHeaders(split < 0 ? normalized : normalized.slice(0, split));
  const text: string[] = [],
    html: string[] = [];
  let partCount = 0;
  const visit = (headers: Map<string, string>, body: string, depth: number): void => {
    if (++partCount > 200 || depth > 20)
      throw new InputError('Email MIME structure is too complex');
    if (/^attachment\b/i.test(headers.get('content-disposition') ?? '')) return;
    const type = headers.get('content-type') ?? 'text/plain';
    const boundary = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(type);
    if (/^multipart\//i.test(type) && boundary) {
      const marker = '--' + (boundary[1] ?? boundary[2]);
      let part: string[] | null = null;
      const flush = () => {
        if (!part) return;
        const source = part.join('\n');
        const at = source.indexOf('\n\n');
        if (at >= 0) visit(parseHeaders(source.slice(0, at)), source.slice(at + 2), depth + 1);
      };
      for (const line of body.split('\n')) {
        if (line.trimEnd() === marker || line.trimEnd() === marker + '--') {
          flush();
          part = null;
          if (line.trimEnd() === marker + '--') break;
          part = [];
        } else part?.push(line);
      }
      flush();
      return;
    }
    if (!/^text\/(plain|html)\b/i.test(type)) return;
    const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(type)?.[1] ?? 'utf-8';
    const decoded = decodeTransfer(body, headers.get('content-transfer-encoding') ?? '', charset);
    (/^text\/html/i.test(type) ? html : text).push(decoded);
  };
  visit(root, split < 0 ? '' : normalized.slice(split + 2), 0);
  return {
    from: decodeHeader(root.get('from') ?? ''),
    to: root.get('delivered-to') ?? root.get('to') ?? '',
    subject: decodeHeader(root.get('subject') ?? ''),
    date: root.get('date'),
    messageId: root.get('message-id'),
    text: text.join('\n'),
    html: html.join('\n'),
  };
}

const MAX_SCAN_CHARS = 65_536;
const MAX_LINE_CHARS = 2_048;

function capExtractionText(text: string): string {
  const bounded = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
  if (!bounded.includes('\n')) {
    return bounded.length > MAX_LINE_CHARS ? bounded.slice(0, MAX_LINE_CHARS) : bounded;
  }
  return bounded
    .split('\n')
    .map((line) => (line.length > MAX_LINE_CHARS ? line.slice(0, MAX_LINE_CHARS) : line))
    .join('\n');
}

function extractHrefFromTag(tagContent: string): string | null {
  const lower = tagContent.toLowerCase();
  let pos = 0;
  while (pos < lower.length) {
    const idx = lower.indexOf('href', pos);
    if (idx < 0) return null;
    if (idx > 0 && !/[\s]/.test(lower[idx - 1]!)) {
      pos = idx + 4;
      continue;
    }
    let cur = idx + 4;
    while (cur < lower.length && /\s/.test(lower[cur]!)) cur++;
    if (lower[cur] !== '=') {
      pos = cur;
      continue;
    }
    cur++;
    while (cur < lower.length && /\s/.test(lower[cur]!)) cur++;
    const quote = tagContent[cur];
    if (quote !== '"' && quote !== "'") {
      pos = cur;
      continue;
    }
    const end = tagContent.indexOf(quote, cur + 1);
    if (end < 0) return null;
    const href = tagContent.slice(cur + 1, end).trim();
    return href || null;
  }
  return null;
}

function isTagNameMatch(tagLower: string, name: string): boolean {
  if (!tagLower.startsWith(name)) return false;
  if (tagLower.length === name.length) return true;
  const next = tagLower[name.length]!;
  return next === ' ' || next === '\t' || next === '\n' || next === '\r' || next === '/';
}

function stripHtml(html: string): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let pendingHref: string | null = null;
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out.push(html.slice(i));
      break;
    }
    if (lt > i) {
      out.push(html.slice(i, lt));
    }
    const gt = html.indexOf('>', lt + 1);
    if (gt < 0) {
      // Unclosed tag with no remaining '>' anywhere in the document; stop scanning linearly.
      break;
    }

    const rawTag = html.slice(lt + 1, gt);
    const tagLower = lower.slice(lt + 1, gt).trim();

    if (isTagNameMatch(tagLower, 'style') || isTagNameMatch(tagLower, 'script')) {
      const blockName = tagLower.startsWith('style') ? 'style' : 'script';
      const closeMarker = `</${blockName}`;
      const closeStart = lower.indexOf(closeMarker, gt + 1);
      if (closeStart < 0) {
        out.push(' ');
        break;
      }
      const closeEnd = html.indexOf('>', closeStart + closeMarker.length);
      out.push(' ');
      if (closeEnd < 0) break;
      i = closeEnd + 1;
      continue;
    }

    if (isTagNameMatch(tagLower, 'a')) {
      pendingHref = extractHrefFromTag(rawTag);
      out.push(' ');
    } else if (tagLower === '/a' || tagLower.startsWith('/a ')) {
      if (pendingHref) {
        out.push(` (${pendingHref}) `);
        pendingHref = null;
      } else {
        out.push(' ');
      }
    } else if (isTagNameMatch(tagLower, 'br')) {
      out.push('\n');
    } else if (/^\/(?:p|div|tr|li|h[1-6])(?:\s|$)/.test(tagLower)) {
      out.push('\n');
    } else {
      out.push(' ');
    }

    i = gt + 1;
  }

  return out
    .join('')
    .replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});/gi, (_, code: string) => {
      const n = code[0]?.toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    })
    .replace(
      /&(pound|euro|yen|dollar|quot|apos);/gi,
      (_, name: string) =>
        ({ pound: '£', euro: '€', yen: '¥', dollar: '$', quot: '"', apos: "'" })[
          name.toLowerCase()
        ] ?? ' ',
    )
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractEmailAddress(headerValue: string): string {
  const angle = /<([^>\s]+@[^>\s]+)>/.exec(headerValue);
  if (angle && angle[1]) return angle[1].trim().toLowerCase();
  const bare = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/.exec(headerValue);
  return bare && bare[1] ? bare[1].trim().toLowerCase() : headerValue.trim().toLowerCase();
}

function inferVendor(fromHeader: string, subject: string): string {
  const displayMatch = /^"?([^"<@]+?)"?\s*</.exec(fromHeader.trim());
  if (displayMatch && displayMatch[1]) {
    const cleaned = displayMatch[1]
      .replace(/\b(billing|receipts|no-?reply|support|team|notifications?|accounts?)\b/gi, '')
      .trim();
    if (cleaned.length >= 2) {
      return cleaned;
    }
  }
  const email = extractEmailAddress(fromHeader);
  const domainPart = email.split('@')[1] ?? '';
  const labels = domainPart.split('.').filter(Boolean);
  const core =
    labels.length >= 2 ? (labels[labels.length - 2] ?? domainPart) : (labels[0] ?? 'Unknown');
  if (core && core !== 'mail' && core !== 'email') {
    return core.charAt(0).toUpperCase() + core.slice(1);
  }
  const subjectBrand = /\bfrom\s+([A-Z][A-Za-z0-9. -]{1,24})/.exec(subject);
  if (subjectBrand && subjectBrand[1]) return subjectBrand[1].trim();
  return 'Unknown Vendor';
}

function extractOtpCode(subject: string, body: string): string | null {
  const combined = subject + '\n' + body;
  const context =
    /\b(verification|one[- ]time|otp|passcode|sign[- ]?in|login|security code|verify your)\b/i.test(
      combined,
    );
  if (!context) return null;
  const patterns = [
    /\b(?:verification|one[- ]time|security|login|sign[- ]?in|confirmation)\s+(?:code|passcode|password|pin)\s*(?:is\s*|[:#-]\s*)?([0-9]{4,8}|[0-9]{3}-[0-9]{3})(?![0-9.,])/i,
    /\b(?:otp|passcode)\s*(?:is\s*|[:#-]\s*)?([0-9]{4,8})(?![0-9.,])/i,
    /^\s*(?:your\s+)?code\s*(?:is\s*|:\s*)([0-9]{4,8})(?![0-9.,])/im,
    /(?:verification code|one[- ]time (?:code|password)|security code|passcode|otp)\s*[:\n]\s*([0-9]{4,8}|[0-9]{3}-[0-9]{3})\s*$/im,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(combined);
    if (match?.[1]) return match[1].replace('-', '');
  }
  return null;
}

const MULTI_PREFIX_CURRENCY: Record<string, string> = {
  'CA$': 'CAD',
  'AU$': 'AUD',
  'A$': 'AUD',
  'US$': 'USD',
  'HK$': 'HKD',
  'S$': 'SGD',
  'NZ$': 'NZD',
  'MX$': 'MXN',
  'R$': 'BRL',
  'CN¥': 'CNY',
  RMB: 'CNY',
};

const SINGLE_SYMBOL_CURRENCY: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₩': 'KRW',
};

function normalizeCurrencyCode(code: string): string {
  const upper = code.toUpperCase();
  return upper === 'RMB' ? 'CNY' : upper;
}

function extractMoney(
  subject: string,
  body: string,
): { amountCents: number | null; currency: string } {
  const text = subject + '\n' + body;
  const empty = { amountCents: null, currency: 'USD' };
  if (!/\b(receipt|invoice|paid|payment|charged|total|trial|subscription)\b/i.test(text))
    return empty;
  const lines = text
    .split('\n')
    .map((line, i) => ({
      line,
      i,
      score: /\b(grand total|total paid|amount paid|amount charged|payment received)\b/i.test(line)
        ? 3
        : /\b(total|charged|paid|amount due)\b/i.test(line)
          ? 2
          : /\b(subtotal|tax)\b/i.test(line)
            ? -1
            : 0,
    }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const codes = 'USD|EUR|GBP|JPY|KRW|CAD|AUD|CHF|CNY|SGD|HKD|NZD|MXN|BRL|VND';
  const multiPrefixes = 'CA\\$|AU\\$|A\\$|US\\$|HK\\$|S\\$|NZ\\$|MX\\$|R\\$|CN¥|RMB';
  const singleSymbols = '[$€£¥₩]';
  const number = '(?<![0-9.,])[0-9]{1,12}(?:[.,][0-9]{1,3}){0,4}(?![0-9])';
  const before = new RegExp(
    '(?:(?<![A-Za-z])(' +
      codes +
      ')(?!\\w)\\s*(' +
      singleSymbols +
      ')?|(?<![A-Za-z])(' +
      multiPrefixes +
      ')|(' +
      singleSymbols +
      '))\\s*(' +
      number +
      ')(?:\\s*(' +
      codes +
      '|RMB)\\b)?',
    'i',
  );
  const after = new RegExp('(' + number + ')\\s*(' + codes + '|RMB)\\b', 'i');
  for (const { line, score } of lines) {
    if (score < 0) continue;
    const a = before.exec(line),
      b = a ? null : after.exec(line);
    const raw = a?.[5] ?? b?.[1];
    if (!raw) continue;
    const multiPrefix = a?.[3]?.toUpperCase();
    const sym = a?.[2] ?? a?.[4];
    const currency = normalizeCurrencyCode(
      a?.[1] ??
        (multiPrefix ? MULTI_PREFIX_CURRENCY[multiPrefix] : undefined) ??
        a?.[6] ??
        b?.[2] ??
        SINGLE_SYMBOL_CURRENCY[sym ?? ''] ??
        'USD',
    );
    let normalized = raw;
    if (raw.includes(',') && raw.includes('.')) {
      const decimal = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? ',' : '.';
      normalized = raw.replaceAll(decimal === ',' ? '.' : ',', '').replace(decimal, '.');
    } else if (raw.includes(',')) {
      normalized = /^[0-9]{1,3}(,[0-9]{3})+$/.test(raw)
        ? raw.replaceAll(',', '')
        : raw.replace(',', '.');
    } else if (/^[0-9]{1,3}(\.[0-9]{3})+$/.test(raw)) normalized = raw.replaceAll('.', '');
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) continue;
    const cents = Math.round(Number(normalized) * 100);
    try {
      return { amountCents: validMoney(cents), currency };
    } catch {
      continue;
    }
  }
  return empty;
}

function parseDateFromText(fragment: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(fragment);
  if (iso && iso[1]) {
    try {
      return validDate(iso[1]);
    } catch {
      return null;
    }
  }

  const mdy =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i.exec(
      fragment,
    );
  if (mdy && mdy[1] && mdy[2] && mdy[3]) {
    const month = MONTH_MAP[mdy[1].toLowerCase()];
    if (month !== undefined) {
      const d = new Date(Date.UTC(Number(mdy[3]), month, Number(mdy[2])));
      if (d.getUTCMonth() === month && d.getUTCDate() === Number(mdy[2])) return d.toISOString();
    }
  }

  const dmy =
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s+(20\d{2})\b/i.exec(
      fragment,
    );
  if (dmy && dmy[1] && dmy[2] && dmy[3]) {
    const month = MONTH_MAP[dmy[2].toLowerCase()];
    if (month !== undefined) {
      const d = new Date(Date.UTC(Number(dmy[3]), month, Number(dmy[1])));
      if (d.getUTCMonth() === month && d.getUTCDate() === Number(dmy[1])) return d.toISOString();
    }
  }

  return null;
}

function extractDatesAndCycle(
  subject: string,
  body: string,
  referenceDate: Date,
): { billingCycle: BillingCycle; renewalAt: string | null; trialEndsAt: string | null } {
  const combined = `${subject}\n${body}`;
  let trialEndsAt: string | null = null;
  let renewalAt: string | null = null;

  const trialLine = /(?:free\s+)?trial\s+(?:ends?|expires?|converts?)[^\n]{0,80}/i.exec(combined);
  if (trialLine) {
    trialEndsAt = parseDateFromText(trialLine[0]);
  }
  if (!trialEndsAt) {
    const trialDaysMatch = /\b(\d{1,2})-day\s+(?:free\s+)?trial\b/i.exec(combined);
    if (trialDaysMatch && trialDaysMatch[1]) {
      const days = Number(trialDaysMatch[1]);
      if (days > 0 && days <= 90) {
        trialEndsAt = new Date(referenceDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
      }
    }
  }

  const renewalLine =
    /(?:renews?(?:\s+automatically)?|next\s+billing\s+date|next\s+charge|renewal\s+date|auto-renews?)[^\n]{0,80}/i.exec(
      combined,
    );
  if (renewalLine) {
    renewalAt = parseDateFromText(renewalLine[0]);
  }

  let billingCycle: BillingCycle = 'one_time';
  if (trialEndsAt || /\bfree trial\b|\btrial started\b|\btrial ends\b/i.test(combined)) {
    billingCycle = 'trial';
  } else if (/\bannual(?:ly)?\b|\byearly\b|\/\s*year\b|\bper year\b/i.test(combined)) {
    billingCycle = 'yearly';
  } else if (/\bmonthly\b|\/\s*mo(?:nth)?\b|\bper month\b|\bsubscription\b/i.test(combined)) {
    billingCycle = 'monthly';
  }

  return { billingCycle, renewalAt, trialEndsAt };
}

function extractInvoiceNumber(subject: string, body: string): string | null {
  const combined = `${subject}\n${body}`;
  const patterns: RegExp[] = [
    /\b(?:invoice|receipt|order)\s*(?:number|no\.?|#)\s*:?\s*([A-Z0-9][A-Z0-9-]{3,28})\b/i,
    /\b(INV-[A-Z0-9-]{3,24})\b/i,
  ];
  for (const p of patterns) {
    const m = p.exec(combined);
    if (m && m[1]) return m[1].trim();
  }
  return null;
}

function extractCancelUrl(body: string): string | null {
  const lines = body.split('\n');
  for (const line of lines) {
    if (
      /\b(cancel|manage\s+(?:your\s+)?(?:subscription|billing|plan)|billing\s+portal)\b/i.test(line)
    ) {
      const urlMatch = /(https?:\/\/[^\s)>"']+)/i.exec(line);
      if (urlMatch && urlMatch[1]) {
        return urlMatch[1].replace(/[.,;]+$/, '');
      }
    }
  }
  for (const line of lines) {
    const directCancel = /(https?:\/\/[^\s)>"']*(?:cancel|billing|subscription)[^\s)>"']*)/i.exec(
      line,
    );
    if (directCancel && directCancel[1]) {
      return directCancel[1].replace(/[.,;]+$/, '');
    }
  }
  return null;
}

const emailSchema = z.object({
  from: z.string().max(2000).optional(),
  to: z.string().max(2000).optional(),
  subject: z.string().max(10000).optional(),
  date: z.string().max(200).optional(),
  messageId: z.string().max(2000).optional(),
  text: z.string().max(MAX_EMAIL_BYTES).optional(),
  html: z.string().max(MAX_EMAIL_BYTES).optional(),
});

export function parseEmail(input: string | StructuredEmailInput): ParsedEmailResult {
  const structured: StructuredEmailInput = emailSchema.parse(
    typeof input === 'string' ? parseRawEml(input) : input,
  );
  if (Buffer.byteLength(JSON.stringify(structured)) > MAX_EMAIL_BYTES)
    throw new InputError('Email exceeds 1 MiB');
  if (!structured.text?.trim() && !structured.html?.trim() && !structured.subject?.trim())
    throw new InputError('Email content is required');

  const from = structured.from?.trim() ?? '';
  const to = extractEmailAddress(structured.to ?? '');
  const subject = structured.subject?.trim() ?? '';
  const body =
    structured.text && structured.text.trim().length > 0
      ? structured.text.trim()
      : structured.html
        ? stripHtml(structured.html)
        : '';

  const parsedDate = structured.date ? new Date(structured.date) : new Date();
  const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const dateIso = safeDate.toISOString();

  const scanSubject = subject.length > MAX_LINE_CHARS ? subject.slice(0, MAX_LINE_CHARS) : subject;
  const scanBody = capExtractionText(body);

  const vendor = inferVendor(from, scanSubject);
  const otpCode = extractOtpCode(scanSubject, scanBody);
  const { amountCents, currency } = extractMoney(scanSubject, scanBody);
  const { billingCycle, renewalAt, trialEndsAt } = extractDatesAndCycle(
    scanSubject,
    scanBody,
    safeDate,
  );
  const invoiceNumber = extractInvoiceNumber(scanSubject, scanBody);
  const cancelUrl = extractCancelUrl(scanBody);

  const hashBasis = JSON.stringify([
    extractEmailAddress(from),
    to,
    structured.messageId?.trim() ?? '',
    subject,
    structured.date?.trim() ?? '',
    body,
  ]);
  const dedupeHash = crypto.createHash('sha256').update(hashBasis).digest('hex');

  const excerpt = body.replace(/\s+/g, ' ').trim().slice(0, 280);

  return {
    from,
    to,
    subject,
    dateIso,
    messageId: structured.messageId?.trim() || null,
    vendor,
    otpCode,
    amountCents,
    currency,
    billingCycle,
    invoiceNumber,
    renewalAt,
    trialEndsAt,
    cancelUrl,
    dedupeHash,
    excerpt,
  };
}

export function ingestEmail(
  repo: LedgerRepository,
  input: string | StructuredEmailInput,
  options?: { project?: string; source?: ReceiptSource; attachmentPath?: string | null },
): IngestEmailResult {
  return repo.transaction(() => {
    const parsed = parseEmail(input);
    const matchedAlias = parsed.to ? repo.findAliasByAddress(parsed.to) : null;

    let projectId: number | null = matchedAlias?.projectId ?? null;
    let resolvedProjectName: string | null = matchedAlias?.projectName ?? null;
    const vendor = matchedAlias?.vendor ?? parsed.vendor;

    if (!projectId && options?.project) {
      const project = repo.ensureProject(options.project);
      projectId = project.id;
      resolvedProjectName = project.name;
    }

    let otp: OtpRecord | null = null;
    let otpDeduplicated = false;
    if (parsed.otpCode) {
      const otpRes = repo.createOtp({
        projectId,
        aliasId: matchedAlias?.id ?? null,
        vendor,
        code: parsed.otpCode,
        subject: parsed.subject || null,
        sender: extractEmailAddress(parsed.from) || null,
        receivedAt: parsed.dateIso,
        expiresAt: new Date(new Date(parsed.dateIso).getTime() + 15 * 60 * 1000).toISOString(),
        dedupeHash: `otp:${parsed.dedupeHash}`,
      });
      otp = otpRes.otp;
      otpDeduplicated = otpRes.deduplicated;
    }

    let receipt: ReceiptRecord | null = null;
    let receiptDeduplicated = false;
    const looksLikeFinancialOrTrial =
      (parsed.amountCents !== null && parsed.amountCents > 0) || parsed.trialEndsAt !== null;

    if (looksLikeFinancialOrTrial) {
      if (!projectId) {
        const fallback = repo.ensureProject(options?.project ?? 'unassigned');
        projectId = fallback.id;
        resolvedProjectName = fallback.name;
      }

      const receiptRes = repo.createReceipt({
        projectId,
        aliasId: matchedAlias?.id ?? null,
        vendor,
        description: parsed.subject || `${vendor} charge`,
        amountCents: parsed.amountCents ?? 0,
        currency: parsed.currency,
        billingCycle: parsed.billingCycle,
        chargedAt: parsed.dateIso,
        renewalAt: parsed.renewalAt,
        trialEndsAt: parsed.trialEndsAt,
        cancelUrl: parsed.cancelUrl,
        invoiceNumber: parsed.invoiceNumber,
        source: options?.source ?? 'email',
        dedupeHash: `rcpt:${parsed.dedupeHash}`,
        attachmentPath: options?.attachmentPath ?? null,
        rawExcerpt: parsed.excerpt || null,
      });
      receipt = receiptRes.receipt;
      receiptDeduplicated = receiptRes.deduplicated;
    }

    return {
      parsed,
      receipt,
      receiptDeduplicated,
      otp,
      otpDeduplicated,
      resolvedProject: resolvedProjectName,
      resolvedAlias: matchedAlias?.address ?? null,
    };
  });
}
