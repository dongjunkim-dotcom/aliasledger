import crypto from 'node:crypto';
import type { LedgerRepository } from '../db/repository.js';
import type { BillingCycle, OtpRecord, ReceiptRecord, ReceiptSource } from '../db/types.js';
import { parseAliasHintFromAddress } from './alias.js';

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

export function parseRawEml(raw: string): StructuredEmailInput {
  const normalized = raw.replace(/\r\n/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  const rawHeaders = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized;
  const rawBody = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : '';

  const headers = parseHeaders(rawHeaders);
  const contentType = headers.get('content-type') ?? 'text/plain';
  const transferEncoding = (headers.get('content-transfer-encoding') ?? '').toLowerCase();

  let textBody = '';
  let htmlBody = '';

  const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(contentType);
  if (boundaryMatch && boundaryMatch[1]) {
    const boundary = boundaryMatch[1];
    const parts = rawBody.split(`--${boundary}`);
    for (const part of parts) {
      if (!part.trim() || part.trim() === '--') continue;
      const partSplit = part.indexOf('\n\n');
      if (partSplit < 0) continue;
      const partHeaders = parseHeaders(part.slice(0, partSplit));
      const partContent = part.slice(partSplit + 2).replace(/\n--$/, '');
      const partType = (partHeaders.get('content-type') ?? 'text/plain').toLowerCase();
      const partEncoding = (partHeaders.get('content-transfer-encoding') ?? '').toLowerCase();
      const decoded = decodeTransferEncoding(partContent, partEncoding);
      if (partType.includes('text/plain') && !textBody) {
        textBody = decoded;
      } else if (partType.includes('text/html') && !htmlBody) {
        htmlBody = decoded;
      }
    }
  } else {
    const decoded = decodeTransferEncoding(rawBody, transferEncoding);
    if (contentType.toLowerCase().includes('text/html')) {
      htmlBody = decoded;
    } else {
      textBody = decoded;
    }
  }

  return {
    from: headers.get('from') ?? '',
    to: headers.get('delivered-to') ?? headers.get('to') ?? '',
    subject: headers.get('subject') ?? '',
    date: headers.get('date') ?? '',
    messageId: headers.get('message-id') ?? undefined,
    text: textBody,
    html: htmlBody,
  };
}

function parseHeaders(rawHeaders: string): Map<string, string> {
  const unfolded = rawHeaders.replace(/\n[ \t]+/g, ' ');
  const map = new Map<string, string>();
  for (const line of unfolded.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!map.has(key)) {
      map.set(key, value);
    }
  }
  return map;
}

function decodeTransferEncoding(content: string, encoding: string): string {
  if (encoding.includes('quoted-printable')) {
    return content
      .replace(/=\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  if (encoding.includes('base64')) {
    try {
      return Buffer.from(content.replace(/\s+/g, ''), 'base64').toString('utf8');
    } catch {
      return content;
    }
  }
  return content;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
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
  const combined = `${subject}\n${body}`;
  const contextualPatterns: RegExp[] = [
    /(?:verification|verify|one-time|otp|passcode|login|sign[- ]?in|security|confirmation)\s*(?:code|pin)?\s*(?:is|:|#|-)?\s*([0-9]{4,8})\b/i,
    /\bcode\s*(?:is|:)\s*([0-9]{4,8})\b/i,
    /(?:enter|use)\s+(?:this\s+)?(?:code\s+)?([0-9]{6})\b/i,
    /\b([0-9]{3}-[0-9]{3})\b(?=[\s\S]{0,60}(?:code|verify|login|sign|otp))/i,
  ];
  for (const pattern of contextualPatterns) {
    const match = pattern.exec(combined);
    if (match && match[1]) {
      const code = match[1].replace(/-/g, '');
      if (!/^20[2-3]\d$/.test(code)) {
        return code;
      }
    }
  }

  // Standalone 6-digit code on its own line when email mentions verification/OTP
  if (/\b(verification|one-time|otp|passcode|sign[- ]?in|login code|verify your)\b/i.test(combined)) {
    const lineMatch = /^\s*([0-9]{6})\s*$/m.exec(body);
    if (lineMatch && lineMatch[1]) {
      return lineMatch[1];
    }
  }

  return null;
}

function extractMoney(subject: string, body: string): { amountCents: number | null; currency: string } {
  const text = `${subject}\n${body}`;
  const lines = text.split('\n');

  const priorityRegex =
    /\b(total|amount paid|amount due|charged|payment received|invoice total|grand total|paid)\b/i;

  const parseLine = (line: string): { amountCents: number; currency: string } | null => {
    const symbolMatch = /([$€£¥₩])\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/.exec(
      line
    );
    if (symbolMatch && symbolMatch[1] && symbolMatch[2]) {
      const sym = symbolMatch[1];
      const num = Number(symbolMatch[2].replace(/,/g, ''));
      if (Number.isFinite(num)) {
        const currency =
          sym === '$' ? 'USD' : sym === '€' ? 'EUR' : sym === '£' ? 'GBP' : sym === '¥' ? 'JPY' : 'KRW';
        return { amountCents: Math.round(num * 100), currency };
      }
    }

    const codeFirst = /\b(USD|EUR|GBP|JPY|KRW|CAD|AUD)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\b/i.exec(
      line
    );
    if (codeFirst && codeFirst[1] && codeFirst[2]) {
      const num = Number(codeFirst[2].replace(/,/g, ''));
      if (Number.isFinite(num)) {
        return { amountCents: Math.round(num * 100), currency: codeFirst[1].toUpperCase() };
      }
    }

    const codeAfter = /\b([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(USD|EUR|GBP|JPY|KRW|CAD|AUD)\b/i.exec(
      line
    );
    if (codeAfter && codeAfter[1] && codeAfter[2]) {
      const num = Number(codeAfter[1].replace(/,/g, ''));
      if (Number.isFinite(num)) {
        return { amountCents: Math.round(num * 100), currency: codeAfter[2].toUpperCase() };
      }
    }

    return null;
  };

  for (const line of lines) {
    if (priorityRegex.test(line)) {
      const found = parseLine(line);
      if (found) return found;
    }
  }

  for (const line of lines) {
    const found = parseLine(line);
    if (found) return found;
  }

  return { amountCents: null, currency: 'USD' };
}

function parseDateFromText(fragment: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(fragment);
  if (iso && iso[1]) {
    const d = new Date(`${iso[1]}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  const mdy =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i.exec(
      fragment
    );
  if (mdy && mdy[1] && mdy[2] && mdy[3]) {
    const month = MONTH_MAP[mdy[1].toLowerCase()];
    if (month !== undefined) {
      const d = new Date(Date.UTC(Number(mdy[3]), month, Number(mdy[2])));
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  const dmy =
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?),?\s+(20\d{2})\b/i.exec(
      fragment
    );
  if (dmy && dmy[1] && dmy[2] && dmy[3]) {
    const month = MONTH_MAP[dmy[2].toLowerCase()];
    if (month !== undefined) {
      const d = new Date(Date.UTC(Number(dmy[3]), month, Number(dmy[1])));
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  return null;
}

function extractDatesAndCycle(
  subject: string,
  body: string,
  referenceDate: Date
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
      combined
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
    if (/\b(cancel|manage\s+(?:your\s+)?(?:subscription|billing|plan)|billing\s+portal)\b/i.test(line)) {
      const urlMatch = /(https?:\/\/[^\s)>"']+)/i.exec(line);
      if (urlMatch && urlMatch[1]) {
        return urlMatch[1].replace(/[.,;]+$/, '');
      }
    }
  }
  const directCancel = /(https?:\/\/[^\s)>"']*(?:cancel|billing|subscription)[^\s)>"']*)/i.exec(body);
  if (directCancel && directCancel[1]) {
    return directCancel[1].replace(/[.,;]+$/, '');
  }
  return null;
}

export function parseEmail(input: string | StructuredEmailInput): ParsedEmailResult {
  const structured: StructuredEmailInput =
    typeof input === 'string' ? parseRawEml(input) : input;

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

  const vendor = inferVendor(from, subject);
  const otpCode = extractOtpCode(subject, body);
  const { amountCents, currency } = extractMoney(subject, body);
  const { billingCycle, renewalAt, trialEndsAt } = extractDatesAndCycle(subject, body, safeDate);
  const invoiceNumber = extractInvoiceNumber(subject, body);
  const cancelUrl = extractCancelUrl(body);

  const hashBasis = structured.messageId?.trim()
    ? `msgid:${structured.messageId.trim()}`
    : JSON.stringify([
        extractEmailAddress(from),
        to,
        subject.toLowerCase(),
        dateIso.slice(0, 16),
        amountCents ?? '',
        otpCode ?? '',
        invoiceNumber ?? '',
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
  options?: { project?: string; source?: ReceiptSource; attachmentPath?: string | null }
): IngestEmailResult {
  const parsed = parseEmail(input);
  const config = repo.getConfig();
  const matchedAlias = parsed.to ? repo.findAliasByAddress(parsed.to) : null;

  let projectId: number | null = matchedAlias?.projectId ?? null;
  let resolvedProjectName: string | null = matchedAlias?.projectName ?? null;
  let vendor = matchedAlias?.vendor ?? parsed.vendor;

  if (!projectId && options?.project) {
    const project = repo.ensureProject(options.project);
    projectId = project.id;
    resolvedProjectName = project.name;
  }

  if (!projectId && parsed.to) {
    const hint = parseAliasHintFromAddress(parsed.to, config);
    if (hint) {
      const project = repo.ensureProject(hint.projectSlug);
      projectId = project.id;
      resolvedProjectName = project.name;
      if (vendor === 'Unknown Vendor') {
        vendor = hint.vendorSlug.charAt(0).toUpperCase() + hint.vendorSlug.slice(1);
      }
    }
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
    parsed.amountCents !== null ||
    parsed.trialEndsAt !== null ||
    parsed.renewalAt !== null ||
    parsed.invoiceNumber !== null;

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
}
