import { LedgerRepository, slugify } from '../db/repository.js';
import type { AliasMode, AliasRecord, LedgerConfig } from '../db/types.js';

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
  const suffixPart = params.suffix && params.suffix > 1 ? `-${params.suffix}` : '';

  if (params.mode === 'domain') {
    const domain = params.customDomain?.trim().toLowerCase();
    if (!domain) {
      throw new Error(
        'Custom domain mode requires a configured domain. Run "aliasledger init --domain <yourdomain.com> --mode domain" or use --mode plus'
      );
    }
    const cleanDomain = domain.replace(/^@+/, '');
    return `${params.projectSlug}.${params.vendorSlug}${suffixPart}@${cleanDomain}`.toLowerCase();
  }

  const email = params.baseEmail.trim().toLowerCase();
  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || atIdx === email.length - 1) {
    throw new Error(
      `Invalid base email "${params.baseEmail}". Run "aliasledger init --email <you@example.com>"`
    );
  }
  const rawLocal = email.slice(0, atIdx);
  const host = email.slice(atIdx + 1);
  // Strip any pre-existing +tag so we produce clean, deterministic plus-aliases.
  const localBase = rawLocal.split('+')[0] ?? rawLocal;
  return `${localBase}+${params.projectSlug}-${params.vendorSlug}${suffixPart}@${host}`;
}

export function parseAliasHintFromAddress(
  address: string,
  config?: LedgerConfig
): { projectSlug: string; vendorSlug: string } | null {
  const normalized = address.trim().toLowerCase();
  const atIdx = normalized.indexOf('@');
  if (atIdx <= 0) return null;
  const local = normalized.slice(0, atIdx);
  const host = normalized.slice(atIdx + 1);

  // Plus-addressing pattern: user+project-vendor@host
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) {
    const tag = local.slice(plusIdx + 1);
    const dashIdx = tag.indexOf('-');
    if (dashIdx > 0 && dashIdx < tag.length - 1) {
      const projectSlug = slugify(tag.slice(0, dashIdx));
      const vendorSlug = slugify(tag.slice(dashIdx + 1).replace(/-\d+$/, ''));
      return { projectSlug, vendorSlug };
    }
  }

  // Catch-all domain pattern: project.vendor@customdomain
  const matchesCustomDomain =
    !config?.customDomain || host === config.customDomain.trim().toLowerCase();
  if (matchesCustomDomain && local.includes('.')) {
    const dotIdx = local.indexOf('.');
    if (dotIdx > 0 && dotIdx < local.length - 1) {
      const projectSlug = slugify(local.slice(0, dotIdx));
      const vendorSlug = slugify(local.slice(dotIdx + 1).replace(/-\d+$/, ''));
      return { projectSlug, vendorSlug };
    }
  }

  return null;
}

export function issueAlias(repo: LedgerRepository, input: CreateAliasInput): CreateAliasResult {
  const config = repo.getConfig();
  const project = repo.ensureProject(input.project);
  const vendorName = input.vendor.trim();
  if (!vendorName) {
    throw new Error('Vendor name must not be empty');
  }
  const vendorSlug = slugify(vendorName);

  const effectiveDomain = input.customDomain ?? config.customDomain;
  const effectiveBaseEmail = input.baseEmail ?? config.baseEmail;
  const mode: AliasMode =
    input.mode ?? (config.aliasMode === 'domain' && effectiveDomain ? 'domain' : 'plus');

  const reuseExisting = input.reuseExisting ?? true;

  if (reuseExisting) {
    const existingForProject = repo.listAliases({ project: project.slug, status: 'active' });
    const match = existingForProject.find(
      (a) => a.vendorSlug === vendorSlug && a.mode === mode
    );
    if (match) {
      return { alias: match, reused: true };
    }
  }

  // Pick first unused address with optional numeric suffix on collision.
  let suffix = 1;
  let candidate = buildAliasAddress({
    mode,
    projectSlug: project.slug,
    vendorSlug,
    baseEmail: effectiveBaseEmail,
    customDomain: effectiveDomain,
    suffix,
  });

  while (repo.findAliasByAddress(candidate) !== null) {
    suffix += 1;
    candidate = buildAliasAddress({
      mode,
      projectSlug: project.slug,
      vendorSlug,
      baseEmail: effectiveBaseEmail,
      customDomain: effectiveDomain,
      suffix,
    });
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
}
