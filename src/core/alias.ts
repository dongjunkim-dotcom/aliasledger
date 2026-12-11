import crypto from 'node:crypto';
import { InputError, validDomain, validEmail, requireText } from './validation.js';
import { LedgerRepository, slugify } from '../db/repository.js';
import type { AliasMode, AliasRecord } from '../db/types.js';

export interface CreateAliasInput {
  project: string;
  vendor: string;
  purpose?: string;
  notes?: string;
  mode?: AliasMode;
  baseEmail?: string;
  customDomain?: string;
  reuseExisting?: boolean;
}

export interface CreateAliasResult {
  alias: AliasRecord;
  reused: boolean;
}

export function buildAliasAddress(params: {
  mode: AliasMode;
  projectSlug: string;
  vendorSlug: string;
  baseEmail: string;
  customDomain: string | null;
  suffix?: number;
}): string {
  if (params.mode !== 'plus' && params.mode !== 'domain')
    throw new InputError('Alias mode must be plus or domain');
  const suffix = params.suffix ?? 1;
  if (!Number.isSafeInteger(suffix) || suffix < 1) throw new InputError('Invalid alias suffix');
  const suffixPart = suffix > 1 ? '-' + suffix : '';
  const project = slugify(requireText(params.projectSlug, 'Project slug'));
  const vendor = slugify(requireText(params.vendorSlug, 'Vendor slug'));
  let host: string, prefix: string, tag: string;
  if (params.mode === 'domain') {
    if (!params.customDomain)
      throw new InputError('Custom domain mode requires a configured domain');
    host = validDomain(params.customDomain);
    prefix = '';
    tag = project + '.' + vendor;
  } else {
    const [local, domain] = validEmail(params.baseEmail).split('@');
    host = domain!;
    prefix = local!.split('+')[0] + '+';
    tag = project + '-' + vendor;
  }
  const available = Math.min(64, 254 - host.length - 1) - prefix.length - suffixPart.length;
  if (available < 12) throw new InputError('Base email local part is too long for project aliases');
  if (tag.length > available) {
    const hash = crypto.createHash('sha256').update(tag).digest('hex').slice(0, 10);
    tag = tag.slice(0, available - 11).replace(/[.-]+$/, '') + '-' + hash;
  }
  return validEmail(prefix + tag + suffixPart + '@' + host);
}

export function issueAlias(repo: LedgerRepository, input: CreateAliasInput): CreateAliasResult {
  return repo.transaction(() => {
    const config = repo.getConfig();
    const project = repo.ensureProject(input.project);
    const vendorName = requireText(input.vendor, 'Vendor', 120);
    const vendorSlug = slugify(vendorName);

    const effectiveDomain = input.customDomain ?? config.customDomain;
    const effectiveBaseEmail = input.baseEmail ?? config.baseEmail;
    const mode: AliasMode =
      input.mode ??
      (input.customDomain
        ? 'domain'
        : input.baseEmail
          ? 'plus'
          : config.aliasMode === 'domain' && effectiveDomain
            ? 'domain'
            : 'plus');

    if (mode === 'domain' && !effectiveDomain) {
      throw new InputError(
        'Custom domain mode requires a configured domain. Run "aliasledger init --domain <domain> --mode domain" or pass --domain',
      );
    }
    if (mode === 'plus' && !effectiveBaseEmail) {
      throw new InputError(
        'Alias creation requires a configured base email or custom domain. Run "aliasledger init --email <address>" or pass --email / --domain',
      );
    }

    const addressFor = (suffix: number) =>
      buildAliasAddress({
        mode,
        projectSlug: project.slug,
        vendorSlug,
        baseEmail: effectiveBaseEmail ?? '',
        customDomain: effectiveDomain,
        suffix,
      });
    const original = addressFor(1);
    const reuseExisting = input.reuseExisting ?? true;

    if (reuseExisting) {
      const existingForProject = repo.listAliases({ project: project.slug, status: 'active' });
      const match = existingForProject.find((a) => {
        if (a.vendor.toLowerCase() !== vendorName.toLowerCase() || a.mode !== mode) return false;
        if (a.address === original) return true;
        const suffix = /-(\d+)@/.exec(a.address)?.[1];
        return suffix !== undefined && a.address === addressFor(Number(suffix));
      });
      if (match) {
        return { alias: match, reused: true };
      }
    }

    // Pick first unused address with optional numeric suffix on collision.
    let suffix = 1;
    let candidate = original;

    while (repo.findAliasByAddress(candidate) !== null) {
      suffix += 1;
      candidate = addressFor(suffix);
    }

    const alias = repo.createAliasRecord({
      projectId: project.id,
      vendor: vendorName,
      vendorSlug,
      address: candidate,
      mode,
      purpose: input.purpose ?? null,
      notes: input.notes ?? null,
    });

    return { alias, reused: false };
  });
}
