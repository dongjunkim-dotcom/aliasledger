#!/usr/bin/env node
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readEmailFile, InputError } from '../core/validation.js';
import { issueAlias } from '../core/alias.js';
import { seedDemoData } from '../core/demo.js';
import { ingestEmail } from '../core/email-parser.js';
import { exportTaxBundle } from '../core/exporter.js';
import {
  formatMoney,
  formatMonthDelta,
  formatMonthLabel,
  formatShortDate,
  parseAmountToCents,
} from '../core/format.js';
import { openLedgerDatabase, resolveDataDir } from '../db/connection.js';
import { currentMonthKey, LedgerRepository } from '../db/repository.js';
import type { AliasMode, AliasStatus } from '../db/types.js';
import { ALIASLEDGER_VERSION } from '../version.js';
import { startUiServer } from '../ui/server.js';
import { getBooleanFlag, getNumberFlag, getStringFlag, parseCliArgs } from './args.js';

function printTable(headers: string[], rows: string[][]): void {
  const widths = headers.map((h, idx) =>
    Math.max(h.length, ...rows.map((r) => (r[idx] ?? '').length)),
  );
  const formatRow = (cols: string[]) =>
    cols.map((col, idx) => col.padEnd(widths[idx] ?? col.length)).join('  ');

  process.stdout.write(`${formatRow(headers)}\n`);
  process.stdout.write(`${widths.map((w) => '-'.repeat(w)).join('  ')}\n`);
  for (const row of rows) {
    process.stdout.write(`${formatRow(row)}\n`);
  }
}

function printHelp(): void {
  const text = [
    `aliasledger ${ALIASLEDGER_VERSION}`,
    'Local-first MCP spend approval gate, project email aliases, and receipt ledger',
    '',
    'Usage',
    '  aliasledger <command> [options]',
    '',
    'Commands',
    '  init                          Configure alias mode, default caps, and local database',
    '  mcp                           Start the stdio MCP server for AI coding agents',
    '  alias create                  Issue a project-scoped email alias',
    '  alias list                    List project email aliases',
    '  alias revoke <id|address>     Revoke an active email alias',
    '  policy set                    Set global or project spend caps and auto-approve limits',
    '  policy list                   List configured spend policies',
    '  pending                       List pending spend approval requests',
    '  approve <id|ref>              Approve a pending spend request',
    '  deny <id|ref>                 Deny a pending spend request',
    '  summary                       Show monthly spend and budget utilization',
    '  trials                        List upcoming trial conversions and renewals',
    '  ingest <file>                 Parse an .eml or JSON webhook file into receipts and OTPs',
    '  export                        Export monthly CSV, JSON, Markdown, and attachments',
    '  demo                          Populate realistic sample projects, aliases, and receipts',
    '  ui                            Start the local web dashboard on 127.0.0.1',
    '',
    'Global options',
    '  --data-dir <path>             Override storage directory (default ~/.aliasledger)',
    '  --json                        Output machine-readable JSON',
    '  --help, -h                    Show this help message',
    '  --version, -v                 Print version',
  ].join('\n');
  process.stdout.write(`${text}\n`);
}

function outputJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export async function runCli(argv: string[]): Promise<void> {
  const { positionals, flags } = parseCliArgs(argv);
  const commandKey = positionals[0] ?? '';
  const allowed: Record<string, string[]> = {
    init: [
      'email',
      'domain',
      'mode',
      'currency',
      'timezone',
      'settlement-tolerance-percent',
      'webhook-url',
      'slack-webhook-url',
      'telegram-bot-token',
      'telegram-chat-id',
      'monthly-cap',
      'auto-approve-under',
    ],
    alias: [
      'project',
      'vendor',
      'purpose',
      'notes',
      'mode',
      'email',
      'domain',
      'force-new',
      'status',
    ],
    policy: [
      'project',
      'monthly-cap',
      'auto-approve-under',
      'currency',
      'require-trial-approval',
      'ttl-minutes',
    ],
    pending: ['project'],
    approve: ['reason'],
    deny: ['reason'],
    summary: ['project', 'month', 'timezone'],
    trials: ['days'],
    ingest: ['project'],
    export: ['month', 'out', 'project', 'bom', 'timezone'],
    demo: [],
    ui: ['host', 'port'],
    mcp: [],
  };
  for (const key of Object.keys(flags)) {
    if (!['help', 'version', 'data-dir', 'json', ...(allowed[commandKey] ?? [])].includes(key))
      throw new InputError('Unknown option --' + key);
    if (
      flags[key] === true &&
      !['help', 'version', 'json', 'force-new', 'bom', 'require-trial-approval'].includes(key)
    )
      throw new InputError('Option --' + key + ' requires a value');
  }
  const jsonMode = getBooleanFlag(flags, 'json') ?? false;
  const dataDir = getStringFlag(flags, 'data-dir');

  if (flags['version']) {
    process.stdout.write(`${ALIASLEDGER_VERSION}\n`);
    return;
  }

  const command = positionals[0];
  if (!command || flags['help']) {
    printHelp();
    return;
  }

  if (command === 'mcp') {
    const { runStdioMcpServer } = await import('../mcp/server.js');
    await runStdioMcpServer(dataDir);
    return;
  }

  if (command === 'ui') {
    const port = getNumberFlag(flags, 'port') ?? 4310;
    const host = getStringFlag(flags, 'host') ?? '127.0.0.1';
    const handle = await startUiServer({ dataDir, host, port });
    process.stdout.write(`AliasLedger local dashboard listening at ${handle.url}\n`);
    process.stdout.write(`Data directory: ${handle.dataDir}\n`);
    process.stdout.write('Press Ctrl+C to stop\n');
    await new Promise<void>((resolve) => {
      const stop = () => {
        void handle.close().then(() => resolve());
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return;
  }

  if (command === 'demo') {
    if (!dataDir)
      throw new InputError('Demo requires --data-dir pointing to an empty demonstration ledger');
    const targetDir = resolveDataDir(dataDir);
    const conn = openLedgerDatabase(targetDir);
    try {
      const summary = seedDemoData(conn);
      if (jsonMode) {
        outputJson(summary);
      } else {
        process.stdout.write(`Seeded demo ledger in ${summary.dataDir}\n`);
        process.stdout.write(
          `Projects: ${summary.projects}  Aliases: ${summary.aliases}  Approvals: ${summary.approvals}  Receipts: ${summary.receipts}  OTPs: ${summary.otps}\n`,
        );
        process.stdout.write('Next: run "aliasledger pending" or "aliasledger ui"\n');
      }
    } finally {
      conn.close();
    }
    return;
  }

  const conn = openLedgerDatabase(dataDir);
  const repo = new LedgerRepository(conn.db);

  try {
    switch (command) {
      case 'init': {
        const email = getStringFlag(flags, 'email');
        const domain = getStringFlag(flags, 'domain');
        const modeFlag = getStringFlag(flags, 'mode') as AliasMode | undefined;
        const currency = getStringFlag(flags, 'currency');
        const timezone = getStringFlag(flags, 'timezone');
        const settlementTolerancePercent = getNumberFlag(flags, 'settlement-tolerance-percent');
        const webhookUrl = getStringFlag(flags, 'webhook-url');
        const slackWebhookUrl = getStringFlag(flags, 'slack-webhook-url');
        const telegramBotToken = getStringFlag(flags, 'telegram-bot-token');
        const telegramChatId = getStringFlag(flags, 'telegram-chat-id');
        const monthlyCapRaw = getStringFlag(flags, 'monthly-cap');
        const autoApproveRaw = getStringFlag(flags, 'auto-approve-under');

        const aliasMode: AliasMode = modeFlag ?? (domain ? 'domain' : repo.getConfig().aliasMode);
        if (aliasMode !== 'plus' && aliasMode !== 'domain') {
          throw new Error('Invalid --mode value. Expected "plus" or "domain"');
        }

        const config = repo.setConfig({
          aliasMode,
          baseEmail: email,
          customDomain: domain,
          defaultCurrency: currency?.toUpperCase(),
          timezone,
          settlementTolerancePercent,
          webhookUrl,
          slackWebhookUrl,
          telegramBotToken,
          telegramChatId,
        });

        let policy = repo.listPolicies().find((p) => p.projectId === null) ?? null;
        if (monthlyCapRaw !== undefined || autoApproveRaw !== undefined || !policy) {
          policy = repo.setPolicy({
            projectName: null,
            monthlyCapCents:
              monthlyCapRaw !== undefined
                ? parseAmountToCents(monthlyCapRaw)
                : (policy?.monthlyCapCents ?? 25000),
            autoApproveUnderCents:
              autoApproveRaw !== undefined
                ? parseAmountToCents(autoApproveRaw)
                : (policy?.autoApproveUnderCents ?? 1500),
            currency: config.defaultCurrency,
          });
        }

        if (jsonMode) {
          outputJson({
            dataDir: conn.dataDir,
            config: {
              ...config,
              webhookUrl: config.webhookUrl ? '[configured]' : null,
              slackWebhookUrl: config.slackWebhookUrl ? '[configured]' : null,
              telegramBotToken: config.telegramBotToken ? '[configured]' : null,
              telegramChatId: config.telegramChatId ? '[configured]' : null,
            },
            defaultPolicy: policy,
          });
        } else {
          process.stdout.write(`Initialized AliasLedger at ${conn.dataDir}\n`);
          process.stdout.write(`Alias mode: ${config.aliasMode}\n`);
          if (config.aliasMode === 'domain' && config.customDomain) {
            process.stdout.write(`Custom domain: ${config.customDomain}\n`);
          } else {
            process.stdout.write(`Base email: ${config.baseEmail ?? 'Not configured'}\n`);
          }
          process.stdout.write(`Timezone: ${config.timezone}\n`);
          process.stdout.write(
            `Settlement tolerance: +${config.settlementTolerancePercent}%\n`,
          );
          process.stdout.write(
            `Default monthly cap: ${policy.monthlyCapCents !== null ? formatMoney(policy.monthlyCapCents, policy.currency) : 'None'}\n`,
          );
          process.stdout.write(
            `Auto-approve under: ${formatMoney(policy.autoApproveUnderCents, policy.currency)}\n`,
          );
        }
        break;
      }

      case 'alias': {
        const sub = positionals[1];
        if (sub === 'create') {
          const project = getStringFlag(flags, 'project');
          const vendor = getStringFlag(flags, 'vendor');
          if (!project || !vendor) {
            throw new Error(
              'Usage: aliasledger alias create --project <name> --vendor <name> [--purpose <text>] [--mode plus|domain] [--email <address>] [--domain <domain>]',
            );
          }
          const mode = getStringFlag(flags, 'mode') as AliasMode | undefined;
          const baseEmail = getStringFlag(flags, 'email');
          const customDomain = getStringFlag(flags, 'domain');
          const purpose = getStringFlag(flags, 'purpose');
          const notes = getStringFlag(flags, 'notes');
          const forceNew = getBooleanFlag(flags, 'force-new') ?? false;
          const res = issueAlias(repo, {
            project,
            vendor,
            mode,
            baseEmail,
            customDomain,
            purpose,
            notes,
            reuseExisting: !forceNew,
          });
          if (jsonMode) {
            outputJson(res);
          } else {
            const label = res.reused ? 'Reused existing alias' : 'Issued alias';
            process.stdout.write(`${label}: ${res.alias.address}\n`);
            process.stdout.write(
              `ID: ${res.alias.id}  Project: ${res.alias.projectName}  Vendor: ${res.alias.vendor}  Mode: ${res.alias.mode}\n`,
            );
          }
          break;
        }

        if (sub === 'list') {
          const project = getStringFlag(flags, 'project');
          const status = (getStringFlag(flags, 'status') ?? 'active') as AliasStatus | 'all';
          if (!['active', 'revoked', 'all'].includes(status))
            throw new InputError('Invalid alias status');
          const aliases = repo.listAliases({ project, status });
          if (jsonMode) {
            outputJson(aliases);
          } else if (aliases.length === 0) {
            process.stdout.write('No aliases found\n');
          } else {
            printTable(
              ['ID', 'Project', 'Vendor', 'Address', 'Mode', 'Status'],
              aliases.map((a) => [
                String(a.id),
                a.projectName,
                a.vendor,
                a.address,
                a.mode,
                a.status,
              ]),
            );
          }
          break;
        }

        if (sub === 'revoke') {
          const target = positionals[2];
          if (!target) {
            throw new Error('Usage: aliasledger alias revoke <id|address>');
          }
          const revoked = repo.revokeAlias(target);
          if (!revoked) {
            throw new Error(`Alias "${target}" not found`);
          }
          if (jsonMode) {
            outputJson(revoked);
          } else {
            process.stdout.write(`Revoked alias ${revoked.address} (ID ${revoked.id})\n`);
          }
          break;
        }

        throw new Error('Unknown alias subcommand. Use: create, list, or revoke');
      }

      case 'policy': {
        const sub = positionals[1];
        if (sub === 'set') {
          const projectName = getStringFlag(flags, 'project') ?? null;
          const monthlyCapRaw = getStringFlag(flags, 'monthly-cap');
          const autoApproveRaw = getStringFlag(flags, 'auto-approve-under');
          const currency = getStringFlag(flags, 'currency');
          const requireTrials = getBooleanFlag(flags, 'require-trial-approval');
          const ttlMinutes = getNumberFlag(flags, 'ttl-minutes');

          const monthlyCapCents =
            monthlyCapRaw !== undefined
              ? monthlyCapRaw.toLowerCase() === 'none'
                ? null
                : parseAmountToCents(monthlyCapRaw)
              : undefined;
          const autoApproveUnderCents =
            autoApproveRaw !== undefined ? parseAmountToCents(autoApproveRaw) : undefined;

          const updated = repo.setPolicy({
            projectName,
            monthlyCapCents,
            autoApproveUnderCents,
            currency,
            requireApprovalForTrials: requireTrials,
            approvalTtlMinutes: ttlMinutes,
          });
          if (jsonMode) {
            outputJson(updated);
          } else {
            const scope = updated.projectName ?? 'Global default';
            process.stdout.write(`Updated policy for ${scope}\n`);
            process.stdout.write(
              `Monthly cap: ${updated.monthlyCapCents !== null ? formatMoney(updated.monthlyCapCents, updated.currency) : 'None'}  Auto-approve under: ${formatMoney(updated.autoApproveUnderCents, updated.currency)}  Trial approval: ${updated.requireApprovalForTrials ? 'required' : 'optional'}  TTL: ${updated.approvalTtlMinutes}m\n`,
            );
          }
          break;
        }

        if (sub === 'list') {
          const policies = repo.listPolicies();
          if (jsonMode) {
            outputJson(policies);
          } else if (policies.length === 0) {
            process.stdout.write('No policies configured. Run "aliasledger policy set"\n');
          } else {
            printTable(
              ['Scope', 'Monthly cap', 'Auto-approve under', 'Trials', 'TTL'],
              policies.map((p) => [
                p.projectName ?? 'Global default',
                p.monthlyCapCents !== null ? formatMoney(p.monthlyCapCents, p.currency) : 'None',
                formatMoney(p.autoApproveUnderCents, p.currency),
                p.requireApprovalForTrials ? 'Require approval' : 'Follow threshold',
                `${p.approvalTtlMinutes}m`,
              ]),
            );
          }
          break;
        }

        throw new Error('Unknown policy subcommand. Use: set or list');
      }

      case 'pending': {
        const project = getStringFlag(flags, 'project');
        const pending = repo.listApprovals({ status: 'pending', project });
        if (jsonMode) {
          outputJson(pending);
        } else if (pending.length === 0) {
          process.stdout.write('No pending spend approvals\n');
        } else {
          printTable(
            ['Ref', 'Project', 'Vendor', 'Amount', 'Cycle', 'Description'],
            pending.map((a) => [
              a.refCode,
              a.projectName,
              a.vendor,
              formatMoney(a.amountCents, a.currency),
              a.billingCycle.replace('_', ' '),
              a.description.slice(0, 48),
            ]),
          );
        }
        break;
      }

      case 'approve':
      case 'deny': {
        const target = positionals[1];
        if (!target) {
          throw new Error(`Usage: aliasledger ${command} <id|ref> [--reason <text>]`);
        }
        const reason = getStringFlag(flags, 'reason');
        const decided = repo.decideApproval(target, command === 'approve' ? 'approved' : 'denied', {
          reason,
          decidedBy: 'cli-owner',
        });
        if (jsonMode) {
          outputJson(decided);
        } else {
          process.stdout.write(
            `${decided.refCode} ${decided.status}: ${decided.vendor} (${formatMoney(decided.amountCents, decided.currency)}) for ${decided.projectName}\n`,
          );
        }
        break;
      }

      case 'summary': {
        const project = getStringFlag(flags, 'project');
        const timezone = getStringFlag(flags, 'timezone');
        const effectiveTz = timezone ?? repo.getConfig().timezone;
        const month = getStringFlag(flags, 'month') ?? currentMonthKey(new Date(), effectiveTz);
        const summary = repo.getSpendSummary({ project, month, timezone });
        if (jsonMode) {
          outputJson(summary);
        } else {
          process.stdout.write(formatMonthLabel(summary.month) + '\n');
          for (const total of summary.byCurrency) {
            process.stdout.write(
              total.currency +
                ' paid: ' +
                formatMoney(total.totalSpentCents, total.currency) +
                ' (' +
                formatMonthDelta(total.totalSpentCents, total.previousMonthTotalSpentCents) +
                '), pending: ' +
                formatMoney(total.pendingAmountCents, total.currency) +
                '\n',
            );
          }
          process.stdout.write(
            'Receipts: ' +
              summary.receiptCount +
              '  Pending approvals: ' +
              summary.pendingCount +
              '\n\n',
          );
          if (summary.byProject.length === 0) {
            process.stdout.write('No project activity recorded\n');
          } else {
            printTable(
              ['Project', 'Paid', 'Monthly cap', 'Reserved', 'Available', 'Receipts', 'Pending'],
              summary.byProject.map((p) => [
                p.projectName,
                formatMoney(p.spentCents, p.currency),
                p.monthlyCapCents !== null ? formatMoney(p.monthlyCapCents, p.currency) : 'None',
                formatMoney(p.reservedCents, p.currency),
                p.remainingCapCents !== null
                  ? formatMoney(p.remainingCapCents, p.currency)
                  : 'No cap',
                String(p.receiptCount),
                String(p.pendingCount),
              ]),
            );
          }
        }
        break;
      }

      case 'trials': {
        const days = getNumberFlag(flags, 'days') ?? 14;
        const renewals = repo.listUpcomingRenewals(days);
        if (jsonMode) {
          outputJson(renewals);
        } else if (renewals.length === 0) {
          process.stdout.write(`No upcoming trials or renewals in the next ${days} days\n`);
        } else {
          printTable(
            ['Date', 'In', 'Type', 'Project', 'Vendor', 'Amount', 'Cancel URL'],
            renewals.map((r) => [
              formatShortDate(r.eventDate),
              `${r.daysUntil}d`,
              r.eventType === 'trial_end' ? 'Trial end' : 'Renewal',
              r.projectName,
              r.vendor,
              formatMoney(r.amountCents, r.currency),
              r.cancelUrl ?? '—',
            ]),
          );
        }
        break;
      }

      case 'ingest': {
        const filePath = positionals[1];
        if (!filePath) {
          throw new Error('Usage: aliasledger ingest <file.eml|payload.json> [--project <name>]');
        }
        const resolved = path.resolve(filePath);
        const raw = readEmailFile(resolved);
        const project = getStringFlag(flags, 'project');
        const result = resolved.toLowerCase().endsWith('.json')
          ? ingestEmail(repo, JSON.parse(raw) as Record<string, string>, {
              project,
              source: 'webhook',
            })
          : ingestEmail(repo, raw, {
              project,
              source: 'email',
            });

        if (jsonMode) {
          outputJson(result);
        } else {
          process.stdout.write(`Ingested ${path.basename(resolved)}\n`);
          if (result.receipt) {
            const dup = result.receiptDeduplicated ? ' (duplicate skipped)' : '';
            process.stdout.write(
              `Receipt${dup}: ${result.receipt.vendor} ${formatMoney(result.receipt.amountCents, result.receipt.currency)} [${result.receipt.projectName}]\n`,
            );
          }
          if (result.otp) {
            const dup = result.otpDeduplicated ? ' (duplicate skipped)' : '';
            process.stdout.write(`OTP${dup}: ${result.otp.code} from ${result.otp.vendor}\n`);
          }
          if (!result.receipt && !result.otp) {
            process.stdout.write('No receipt amount, renewal date, or OTP code detected\n');
          }
        }
        break;
      }

      case 'export': {
        const timezone = getStringFlag(flags, 'timezone');
        const effectiveTz = timezone ?? repo.getConfig().timezone;
        const month = getStringFlag(flags, 'month') ?? currentMonthKey(new Date(), effectiveTz);
        const outDir = getStringFlag(flags, 'out');
        if (!outDir) {
          throw new Error(
            'Usage: aliasledger export --month YYYY-MM --out <dir> [--project <name>] [--timezone <IANA>] [--bom]',
          );
        }
        const project = getStringFlag(flags, 'project');
        const includeBom = getBooleanFlag(flags, 'bom') ?? false;
        const result = exportTaxBundle(repo, { month, outDir, project, includeBom, timezone });
        if (jsonMode) {
          outputJson(result);
        } else {
          process.stdout.write(`Exported tax bundle for ${result.month} to ${result.outDir}\n`);
          process.stdout.write(`CSV: ${result.csvPath}\n`);
          process.stdout.write(`JSON: ${result.jsonPath}\n`);
          process.stdout.write(`Summary: ${result.markdownPath}\n`);
          process.stdout.write(
            `Receipts: ${result.receiptCount}  Attachments copied: ${result.attachmentsCopied}\n`,
          );
        }
        break;
      }

      default:
        throw new Error(`Unknown command "${command}". Run "aliasledger --help"`);
    }
  } finally {
    conn.close();
  }
}

const isDirectExecution =
  process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runCli(process.argv.slice(2)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${message}\n`);
    process.exit(1);
  });
}
