import fs from 'node:fs';
import path from 'node:path';
import { domainToASCII } from 'node:url';

export class InputError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function requireText(value: string, label: string, max = 500): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  ) {
    throw new InputError(`${label} must contain 1 to ${max} characters without control characters`);
  }
  return value.trim();
}

const supportedCurrencies = new Set(Intl.supportedValuesOf('currency'));

export function validCurrency(value: string): string {
  const code = value.trim().toUpperCase();
  if (!supportedCurrencies.has(code)) throw new InputError('Unsupported currency code');
  return code;
}

export function validMoney(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000) {
    throw new InputError('Amount must be an integer between 0 and 1000000000000 hundredths');
  }
  return value;
}

export function validDate(value: string): string {
  if (
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
  ) {
    throw new InputError('Date must be YYYY-MM-DD or an ISO timestamp with a timezone');
  }
  const date = new Date(value);
  const day = value.slice(0, 10);
  if (
    !Number.isFinite(date.getTime()) ||
    new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day
  ) {
    throw new InputError('Invalid calendar date');
  }
  return date.toISOString();
}

export function validDomain(value: string): string {
  const domain = domainToASCII(value.trim().toLowerCase());
  if (
    !domain ||
    domain.length > 253 ||
    !domain.includes('.') ||
    domain.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    throw new InputError('Invalid email domain');
  }
  return domain;
}

export function validEmail(value: string): string {
  const parts = value.trim().toLowerCase().split('@');
  const local = parts[0] ?? '';
  if (
    parts.length !== 2 ||
    local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)
  ) {
    throw new InputError('Invalid base email address');
  }
  const email = `${local}@${validDomain(parts[1]!)}`;
  if (email.length > 254) throw new InputError('Email address exceeds 254 characters');
  return email;
}

export function httpUrl(value: string, outbound = false): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InputError('Invalid HTTP URL');
  }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && (!outbound || local)))
  ) {
    throw new InputError(
      outbound
        ? 'Use HTTPS or explicit loopback HTTP for notifications'
        : 'URL must use HTTP or HTTPS without credentials',
    );
  }
  return url.href;
}

export function defaultTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return tz;
    }
  } catch {
    // fall back to UTC
  }
  return 'UTC';
}

export function validTimeZone(value: string): string {
  const trimmed = requireText(value, 'Timezone', 100);
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).resolvedOptions().timeZone;
  } catch {
    throw new InputError(`Invalid IANA timezone: "${trimmed}"`);
  }
}

export function validSettlementTolerancePercent(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new InputError('Settlement tolerance percent must be an integer from 0 to 100');
  }
  return value;
}

export function isWithin(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function assertLexicallyContained(root: string, candidate: string, message: string): string {
  if (typeof candidate !== 'string' || !candidate || candidate.includes('\0')) {
    throw new InputError(message);
  }
  // Reject UNC, network, and Win32 device namespace paths before touching the filesystem.
  if (/^(?:\\\\|\/\/)/.test(candidate)) {
    throw new InputError(message);
  }
  const resolvedRoot = path.resolve(root);
  if (/^[a-zA-Z]:/.test(candidate)) {
    // Reject drive-prefixed paths on non-Windows, drive-relative paths (e.g. C:foo),
    // and any drive-prefixed path not strictly within resolvedRoot.
    if (
      process.platform !== 'win32' ||
      !/^[a-zA-Z]:[\\/]/.test(candidate) ||
      !isWithin(resolvedRoot, path.resolve(candidate))
    ) {
      throw new InputError(message);
    }
  }
  const resolvedCandidate = path.resolve(resolvedRoot, candidate);
  if (!isWithin(resolvedRoot, resolvedCandidate)) {
    throw new InputError(message);
  }
  return resolvedCandidate;
}

export function containedFile(root: string, candidate: string): string {
  const msg = 'File must be a regular file inside the allowed directory';
  const resolvedCandidate = assertLexicallyContained(root, candidate, msg);
  if (fs.lstatSync(root).isSymbolicLink())
    throw new InputError('Allowed directory must not be a symbolic link');
  const realRoot = fs.realpathSync(root);
  const realFile = fs.realpathSync(resolvedCandidate);
  if (!isWithin(realRoot, realFile) || !fs.statSync(realFile).isFile()) {
    throw new InputError(msg);
  }
  return realFile;
}

export function containedOutputDir(root: string, candidate: string): string {
  const resolvedCandidate = assertLexicallyContained(
    root,
    candidate,
    'Output must remain inside the allowed directory',
  );
  if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink())
    throw new InputError('Output directory must not be a symbolic link');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  let current = fs.realpathSync(root);
  for (const part of path
    .relative(path.resolve(root), resolvedCandidate)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, part);
    if (fs.existsSync(current)) {
      if (fs.lstatSync(current).isSymbolicLink() || !fs.statSync(current).isDirectory())
        throw new InputError('Output path must contain only regular directories');
    } else fs.mkdirSync(current, { mode: 0o700 });
  }
  return current;
}

export const MAX_EMAIL_BYTES = 1024 * 1024;

export function readEmailFile(file: string, root?: string): string {
  if (!/\.(eml|json)$/i.test(file)) throw new InputError('Email file must use .eml or .json');
  const resolved = root ? containedFile(root, file) : path.resolve(file);
  const fd = fs.openSync(resolved, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_EMAIL_BYTES)
      throw new InputError('Email file must be a regular file no larger than 1 MiB');
    const bytes = Buffer.alloc(MAX_EMAIL_BYTES + 1);
    let total = 0;
    while (total < bytes.length) {
      const count = fs.readSync(fd, bytes, total, bytes.length - total, null);
      if (!count) break;
      total += count;
    }
    if (total > MAX_EMAIL_BYTES) throw new InputError('Email exceeds 1 MiB');
    return bytes.subarray(0, total).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
