import path from 'node:path';
import {
  InputError,
  containedOutputDir,
  readEmailFile,
  MAX_EMAIL_BYTES,
} from '../core/validation.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { issueAlias } from '../core/alias.js';
import { ingestEmail } from '../core/email-parser.js';
import { exportTaxBundle } from '../core/exporter.js';
import { formatMoney, parseAmountToCents } from '../core/format.js';
import { evaluateSpendApproval } from '../core/policy.js';
import { openLedgerDatabase, type LedgerConnection } from '../db/connection.js';
import { currentMonthKey, LedgerRepository } from '../db/repository.js';

import { ALIASLEDGER_VERSION } from '../version.js';

function jsonResult(data: unknown, isError: boolean = false) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    isError,
  };
}

export function createAliasLedgerMcpServer(conn: LedgerConnection): McpServer {
  const repo = new LedgerRepository(conn.db);
  const server = new McpServer({
    name: 'aliasledger',
    version: ALIASLEDGER_VERSION,
  });

  // 1. create_alias
  server.registerTool(
    'create_alias',
    {
      title: 'Create project email alias',
      description:
        'Issue a project-scoped email alias for a vendor signup or subscription. Supports custom catch-all domains (project.vendor@domain) and plus-addressing on compatible inboxes (user+project-vendor@host).',
      inputSchema: {
        project: z.string().trim().min(1).max(500).describe('Project name or slug, e.g. tilltest'),
        vendor: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe('Vendor or SaaS name, e.g. Namecheap or Fly.io'),
        purpose: z.string().max(10000).optional().describe('Short reason this alias is needed'),
        notes: z
          .string()
          .max(10000)
          .optional()
          .describe('Optional notes stored on the alias record'),
        mode: z
          .enum(['plus', 'domain'])
          .optional()
          .describe('Override default alias mode (plus or domain)'),
        reuseExisting: z
          .boolean()
          .optional()
          .describe(
            'Reuse an active alias for the same project and vendor if present (default true)',
          ),
      },
    },
    async (args) => {
      try {
        const res = issueAlias(repo, {
          project: args.project,
          vendor: args.vendor,
          purpose: args.purpose,
          notes: args.notes,
          mode: args.mode,
          reuseExisting: args.reuseExisting ?? true,
        });
        return jsonResult({
          address: res.alias.address,
          reused: res.reused,
          alias: res.alias,
        });
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  // 2. list_aliases
  server.registerTool(
    'list_aliases',
    {
      title: 'List project email aliases',
      description: 'List issued project email aliases, optionally filtered by project or status.',
      inputSchema: {
        project: z.string().max(10000).optional().describe('Optional project name or slug filter'),
        status: z
          .enum(['active', 'revoked', 'all'])
          .optional()
          .describe('Filter by alias status (default active)'),
      },
    },
    async (args) => {
      const aliases = repo.listAliases({
        project: args.project,
        status: args.status ?? 'active',
      });
      return jsonResult({
        count: aliases.length,
        aliases,
      });
    },
  );

  // 3. revoke_alias
  server.registerTool(
    'revoke_alias',
    {
      title: 'Revoke email alias',
      description:
        'Mark an alias revoked locally by ID or address. This does not disable delivery at the email provider.',
      inputSchema: {
        idOrAddress: z
          .union([z.number().int().positive(), z.string().trim().min(1).max(500)])
          .describe('Alias ID or full email address to revoke'),
      },
    },
    async (args) => {
      const revoked = repo.revokeAlias(args.idOrAddress);
      if (!revoked) {
        return jsonResult({ error: `Alias "${args.idOrAddress}" not found` }, true);
      }
      return jsonResult({ alias: revoked });
    },
  );

  // 4. request_spend_approval
  server.registerTool(
    'request_spend_approval',
    {
      title: 'Request spend approval',
      description:
        'Record an advisory spend decision and reserve budget in the project policy currency. Includes paid receipts and unsettled approvals. An agent must respect this result; no payment provider is controlled. For trials, amount is the expected conversion cost.',
      inputSchema: {
        project: z.string().trim().min(1).max(500).describe('Project name or slug'),
        vendor: z.string().trim().min(1).max(500).describe('Vendor name'),
        description: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe('What is being purchased or upgraded'),
        amount: z
          .number()
          .nonnegative()
          .describe('Amount in major currency units (e.g. 24.50 for $24.50)'),
        currency: z
          .string()
          .regex(/^[A-Za-z]{3}$/)
          .optional()
          .describe('3-letter ISO currency code, e.g. USD'),
        billingCycle: z
          .enum(['one_time', 'monthly', 'yearly', 'trial'])
          .optional()
          .describe('Billing cadence (default one_time)'),
        trialDays: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Length of trial in days if starting a trial'),
        requestedBy: z
          .string()
          .max(500)
          .optional()
          .describe('Identifier of the requesting agent, e.g. claude-code'),
        aliasAddress: z
          .string()
          .max(254)
          .optional()
          .describe('Project email alias associated with this vendor'),
      },
    },
    async (args) => {
      try {
        const amountCents = parseAmountToCents(args.amount);
        const evaluation = await evaluateSpendApproval(repo, {
          project: args.project,
          vendor: args.vendor,
          description: args.description,
          amountCents,
          currency: args.currency,
          billingCycle: args.billingCycle,
          trialDays: args.trialDays,
          requestedBy: args.requestedBy,
          aliasAddress: args.aliasAddress,
        });

        return jsonResult({
          refCode: evaluation.approval.refCode,
          status: evaluation.approval.status,
          approved: evaluation.approval.status === 'approved',
          autoApproved: evaluation.autoApproved,
          reservedCents: evaluation.reservedCents,
          blockedByCap: evaluation.blockedByCap,
          requiresHumanApproval: evaluation.requiresHumanApproval,
          reason: evaluation.approval.decisionReason,
          amountFormatted: formatMoney(
            evaluation.approval.amountCents,
            evaluation.approval.currency,
          ),
          monthSpentFormatted: formatMoney(
            evaluation.monthSpentCents,
            evaluation.approval.currency,
          ),
          projectedMonthSpentFormatted: formatMoney(
            evaluation.projectedMonthSpentCents,
            evaluation.approval.currency,
          ),
          monthlyCapFormatted:
            evaluation.policy.monthlyCapCents !== null
              ? formatMoney(evaluation.policy.monthlyCapCents, evaluation.policy.currency)
              : null,
          nextStep:
            evaluation.approval.status === 'pending'
              ? `Ask the owner to run "aliasledger approve ${evaluation.approval.refCode}" or approve in the local UI, then poll check_approval_status.`
              : evaluation.approval.status === 'approved'
                ? 'This approval is for one purchase. Call record_receipt with approvalRef once billed to settle its reservation.'
                : 'Do not proceed with this purchase.',
          approval: evaluation.approval,
          notifications: evaluation.notifications,
        });
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  // 5. check_approval_status
  server.registerTool(
    'check_approval_status',
    {
      title: 'Check spend approval status',
      description:
        'Check the current decision status of a spend approval request by ID or reference code (e.g. APR-001).',
      inputSchema: {
        idOrRef: z
          .union([z.number().int().positive(), z.string().trim().min(1).max(500)])
          .describe('Approval numeric ID or reference code such as APR-001'),
      },
    },
    async (args) => {
      const approval = repo.getApprovalByIdOrRef(args.idOrRef);
      if (!approval) {
        return jsonResult({ error: `Approval "${args.idOrRef}" not found` }, true);
      }
      return jsonResult({
        refCode: approval.refCode,
        status: approval.status,
        approved: approval.status === 'approved' && approval.settledAt === null,
        decisionReason: approval.decisionReason,
        approval,
      });
    },
  );

  // 6. record_receipt
  server.registerTool(
    'record_receipt',
    {
      title: 'Record receipt in local ledger',
      description:
        'Manually record a purchase receipt, recurring subscription, or trial conversion date into the local SQLite ledger.',
      inputSchema: {
        project: z.string().trim().min(1).max(500).describe('Project name or slug'),
        vendor: z.string().trim().min(1).max(500).describe('Vendor name'),
        amount: z.number().nonnegative().describe('Amount in major currency units, e.g. 19.99'),
        currency: z
          .string()
          .regex(/^[A-Za-z]{3}$/)
          .optional()
          .describe('3-letter ISO currency code (default configured ledger currency)'),
        description: z.string().max(10000).optional().describe('Line-item description'),
        billingCycle: z
          .enum(['one_time', 'monthly', 'yearly', 'trial'])
          .optional()
          .describe('Billing cadence (default one_time)'),
        approvalRef: z
          .union([z.number().int().positive(), z.string().trim().min(1).max(100)])
          .optional()
          .describe(
            'Approved request ID or APR reference to settle once billed; must match project and currency and fall within configured settlement tolerance',
          ),
        chargedAt: z
          .string()
          .max(10000)
          .optional()
          .describe('ISO timestamp when charged (default now)'),
        renewalAt: z.string().max(10000).optional().describe('ISO timestamp for next renewal date'),
        trialEndsAt: z.string().max(10000).optional().describe('ISO timestamp when trial converts'),
        cancelUrl: z.string().max(10000).optional().describe('Billing or cancellation URL'),
        invoiceNumber: z.string().max(10000).optional().describe('Invoice or order number'),
        aliasAddress: z
          .string()
          .max(10000)
          .optional()
          .describe('Email alias linked to this charge'),
      },
    },
    async (args) => {
      try {
        const project = repo.ensureProject(args.project);
        const alias = args.aliasAddress ? repo.findAliasByAddress(args.aliasAddress) : null;
        if (args.aliasAddress && !alias) throw new InputError('Alias not found');
        const amountCents = parseAmountToCents(args.amount);
        const result = repo.createReceipt({
          projectId: project.id,
          aliasId: alias?.id ?? null,
          vendor: args.vendor,
          description: args.description ?? null,
          amountCents,
          currency: (args.currency ?? repo.getConfig().defaultCurrency).toUpperCase(),
          billingCycle: args.billingCycle ?? 'one_time',
          chargedAt: args.chargedAt ?? new Date().toISOString(),
          renewalAt: args.renewalAt ?? null,
          trialEndsAt: args.trialEndsAt ?? null,
          cancelUrl: args.cancelUrl ?? null,
          invoiceNumber: args.invoiceNumber ?? null,
          source: 'manual',
          approvalRef: args.approvalRef,
        });
        return jsonResult({
          deduplicated: result.deduplicated,
          receipt: result.receipt,
        });
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  // 7. ingest_email
  server.registerTool(
    'ingest_email',
    {
      title: 'Ingest email receipt or OTP',
      description:
        'Parse a raw .eml string, local .eml file path, or structured email fields to extract OTP verification codes, invoice amounts, renewal dates, trial end dates, and cancel links idempotently.',
      inputSchema: {
        rawEml: z.string().max(MAX_EMAIL_BYTES).optional().describe('Raw RFC 822 email source'),
        filePath: z
          .string()
          .max(10000)
          .optional()
          .describe(
            'Path beneath the ledger inbox directory to an .eml or .json file (maximum 1 MiB)',
          ),
        messageId: z
          .string()
          .max(2000)
          .optional()
          .describe('Original message ID for stable deduplication'),
        from: z
          .string()
          .max(10000)
          .optional()
          .describe('Sender header if passing structured fields'),
        to: z
          .string()
          .max(10000)
          .optional()
          .describe('Recipient alias address if passing structured fields'),
        subject: z
          .string()
          .max(10000)
          .optional()
          .describe('Email subject if passing structured fields'),
        text: z
          .string()
          .max(MAX_EMAIL_BYTES)
          .optional()
          .describe('Plain-text body if passing structured fields'),
        html: z
          .string()
          .max(MAX_EMAIL_BYTES)
          .optional()
          .describe('HTML body if passing structured fields'),
        date: z.string().max(10000).optional().describe('Email date header or ISO timestamp'),
        project: z
          .string()
          .max(500)
          .optional()
          .describe('Fallback project name if recipient alias cannot be matched'),
      },
    },
    async (args) => {
      try {
        let result;
        if (args.filePath) {
          const content = readEmailFile(args.filePath, path.join(conn.dataDir, 'inbox'));
          if (args.filePath.toLowerCase().endsWith('.json')) {
            const parsedJson = JSON.parse(content) as Record<string, string>;
            result = ingestEmail(repo, parsedJson, {
              project: args.project,
              source: 'webhook',
            });
          } else {
            result = ingestEmail(repo, content, {
              project: args.project,
              source: 'email',
            });
          }
        } else if (args.rawEml) {
          result = ingestEmail(repo, args.rawEml, {
            project: args.project,
            source: 'email',
          });
        } else {
          result = ingestEmail(
            repo,
            {
              messageId: args.messageId,
              from: args.from,
              to: args.to,
              subject: args.subject,
              text: args.text,
              html: args.html,
              date: args.date,
            },
            {
              project: args.project,
              source: 'webhook',
            },
          );
        }

        return jsonResult(result);
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  // 8. get_spend_summary
  server.registerTool(
    'get_spend_summary',
    {
      title: 'Get monthly spend summary',
      description:
        'Return paid spend and pending totals grouped by currency, with project and vendor rows. Trial estimates are excluded from paid totals; scalar totals are null when currencies differ.',
      inputSchema: {
        project: z.string().max(10000).optional().describe('Optional project name or slug filter'),
        month: z
          .string()
          .regex(/^(?:[1-9]\d{3})-(?:0[1-9]|1[0-2])$/)
          .optional()
          .describe('Target month in YYYY-MM format (default current month in configured timezone)'),
        timezone: z
          .string()
          .max(100)
          .optional()
          .describe('Optional IANA timezone override for month boundaries, e.g. Asia/Seoul'),
      },
    },
    async (args) => {
      try {
        const effectiveTz = args.timezone ?? repo.getConfig().timezone;
        const summary = repo.getSpendSummary({
          project: args.project,
          month: args.month ?? currentMonthKey(new Date(), effectiveTz),
          timezone: args.timezone,
        });
        return jsonResult(summary);
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  // 9. list_upcoming_renewals
  server.registerTool(
    'list_upcoming_renewals',
    {
      title: 'List upcoming renewals and trials',
      description:
        'List subscriptions renewing or free trials converting within the next N days, including cancel URLs.',
      inputSchema: {
        days: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe('Lookahead window in days (default 14)'),
      },
    },
    async (args) => {
      const renewals = repo.listUpcomingRenewals(args.days ?? 14);
      return jsonResult({
        days: args.days ?? 14,
        count: renewals.length,
        renewals,
      });
    },
  );

  // 10. export_tax_bundle
  server.registerTool(
    'export_tax_bundle',
    {
      title: 'Export monthly tax bundle',
      description:
        'Export a monthly bookkeeping bundle containing CSV, JSON, Markdown summary, and organized receipt attachments.',
      inputSchema: {
        month: z
          .string()
          .regex(/^(?:[1-9]\d{3})-(?:0[1-9]|1[0-2])$/)
          .describe('Month to export in YYYY-MM format'),
        outDir: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .describe(
            'New output directory beneath the ledger exports directory (relative name or contained absolute path); existing files are never overwritten',
          ),
        project: z.string().max(10000).optional().describe('Optional project name filter'),
        timezone: z
          .string()
          .max(100)
          .optional()
          .describe('Optional IANA timezone override for month boundaries, e.g. Asia/Seoul'),
        includeBom: z
          .boolean()
          .optional()
          .describe('Prepend UTF-8 BOM to CSV for Excel compatibility (default false)'),
      },
    },
    async (args) => {
      try {
        const outDir = containedOutputDir(path.join(conn.dataDir, 'exports'), args.outDir);
        const res = exportTaxBundle(repo, {
          month: args.month,
          outDir,
          project: args.project,
          includeBom: args.includeBom ?? false,
          timezone: args.timezone,
        });
        return jsonResult(res);
      } catch (error) {
        return jsonResult({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  return server;
}

export async function runStdioMcpServer(dataDir?: string): Promise<void> {
  const conn = openLedgerDatabase(dataDir);
  const server = createAliasLedgerMcpServer(conn);
  const transport = new StdioServerTransport();

  const cleanup = () => {
    try {
      conn.close();
    } catch {
      // ignore close errors on shutdown
    }
  };

  transport.onclose = cleanup;
  process.once('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.once('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  await server.connect(transport);
}
