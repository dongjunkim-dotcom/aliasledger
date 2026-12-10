import fs from 'node:fs';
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

export const ALIASLEDGER_VERSION = '0.1.0';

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
        'Issue a project-scoped email alias for a vendor signup or subscription. Supports custom catch-all domains (project.vendor@domain) and zero-setup plus-addressing (user+project-vendor@host).',
      inputSchema: {
        project: z.string().min(1).describe('Project name or slug, e.g. tilltest'),
        vendor: z.string().min(1).describe('Vendor or SaaS name, e.g. Namecheap or Fly.io'),
        purpose: z.string().optional().describe('Short reason this alias is needed'),
        notes: z.string().optional().describe('Optional notes stored on the alias record'),
        mode: z
          .enum(['plus', 'domain'])
          .optional()
          .describe('Override default alias mode (plus or domain)'),
        reuseExisting: z
          .boolean()
          .optional()
          .describe('Reuse an active alias for the same project and vendor if present (default true)'),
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
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
  );

  // 2. list_aliases
  server.registerTool(
    'list_aliases',
    {
      title: 'List project email aliases',
      description: 'List issued project email aliases, optionally filtered by project or status.',
      inputSchema: {
        project: z.string().optional().describe('Optional project name or slug filter'),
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
    }
  );

  // 3. revoke_alias
  server.registerTool(
    'revoke_alias',
    {
      title: 'Revoke email alias',
      description: 'Mark an email alias as revoked by its numeric ID or email address.',
      inputSchema: {
        idOrAddress: z
          .union([z.number().int().positive(), z.string().min(1)])
          .describe('Alias ID or full email address to revoke'),
      },
    },
    async (args) => {
      const revoked = repo.revokeAlias(args.idOrAddress);
      if (!revoked) {
        return jsonResult({ error: `Alias "${args.idOrAddress}" not found` }, true);
      }
      return jsonResult({ alias: revoked });
    }
  );

  // 4. request_spend_approval
  server.registerTool(
    'request_spend_approval',
    {
      title: 'Request spend approval',
      description:
        'Gate any purchase, domain registration, API credit top-up, plan upgrade, or auto-renewing trial against local budget policies. Auto-approves under threshold, blocks over monthly cap, or queues for human approval.',
      inputSchema: {
        project: z.string().min(1).describe('Project name or slug'),
        vendor: z.string().min(1).describe('Vendor name'),
        description: z.string().min(1).describe('What is being purchased or upgraded'),
        amount: z
          .number()
          .nonnegative()
          .describe('Amount in major currency units (e.g. 24.50 for $24.50)'),
        currency: z.string().length(3).optional().describe('3-letter ISO currency code, e.g. USD'),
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
          .optional()
          .describe('Identifier of the requesting agent, e.g. claude-code'),
        aliasAddress: z
          .string()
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
          blockedByCap: evaluation.blockedByCap,
          requiresHumanApproval: evaluation.requiresHumanApproval,
          reason: evaluation.approval.decisionReason,
          amountFormatted: formatMoney(
            evaluation.approval.amountCents,
            evaluation.approval.currency
          ),
          monthSpentFormatted: formatMoney(
            evaluation.monthSpentCents,
            evaluation.approval.currency
          ),
          projectedMonthSpentFormatted: formatMoney(
            evaluation.projectedMonthSpentCents,
            evaluation.approval.currency
          ),
          monthlyCapFormatted:
            evaluation.policy.monthlyCapCents !== null
              ? formatMoney(evaluation.policy.monthlyCapCents, evaluation.approval.currency)
              : null,
          nextStep:
            evaluation.approval.status === 'pending'
              ? `Ask the owner to run "aliasledger approve ${evaluation.approval.refCode}" or approve in the local UI, then poll check_approval_status.`
              : evaluation.approval.status === 'approved'
                ? 'Proceed with the purchase and call record_receipt once billed.'
                : 'Do not proceed with this purchase.',
          approval: evaluation.approval,
          notifications: evaluation.notifications,
        });
      } catch (error) {
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
  );

  // 5. check_approval_status
  server.registerTool(
    'check_approval_status',
    {
      title: 'Check spend approval status',
      description: 'Check the current decision status of a spend approval request by ID or reference code (e.g. APR-001).',
      inputSchema: {
        idOrRef: z
          .union([z.number().int().positive(), z.string().min(1)])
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
        approved: approval.status === 'approved',
        decisionReason: approval.decisionReason,
        approval,
      });
    }
  );

  // 6. record_receipt
  server.registerTool(
    'record_receipt',
    {
      title: 'Record receipt in local ledger',
      description:
        'Manually record a purchase receipt, recurring subscription, or trial conversion date into the local SQLite ledger.',
      inputSchema: {
        project: z.string().min(1).describe('Project name or slug'),
        vendor: z.string().min(1).describe('Vendor name'),
        amount: z.number().nonnegative().describe('Amount in major currency units, e.g. 19.99'),
        currency: z.string().length(3).optional().describe('3-letter ISO currency code (default USD)'),
        description: z.string().optional().describe('Line-item description'),
        billingCycle: z
          .enum(['one_time', 'monthly', 'yearly', 'trial'])
          .optional()
          .describe('Billing cadence (default one_time)'),
        chargedAt: z.string().optional().describe('ISO timestamp when charged (default now)'),
        renewalAt: z.string().optional().describe('ISO timestamp for next renewal date'),
        trialEndsAt: z.string().optional().describe('ISO timestamp when trial converts'),
        cancelUrl: z.string().optional().describe('Billing or cancellation URL'),
        invoiceNumber: z.string().optional().describe('Invoice or order number'),
        aliasAddress: z.string().optional().describe('Email alias linked to this charge'),
      },
    },
    async (args) => {
      try {
        const project = repo.ensureProject(args.project);
        const alias = args.aliasAddress ? repo.findAliasByAddress(args.aliasAddress) : null;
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
        });
        return jsonResult({
          deduplicated: result.deduplicated,
          receipt: result.receipt,
        });
      } catch (error) {
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
  );

  // 7. ingest_email
  server.registerTool(
    'ingest_email',
    {
      title: 'Ingest email receipt or OTP',
      description:
        'Parse a raw .eml string, local .eml file path, or structured email fields to extract OTP verification codes, invoice amounts, renewal dates, trial end dates, and cancel links idempotently.',
      inputSchema: {
        rawEml: z.string().optional().describe('Raw RFC 822 email source'),
        filePath: z.string().optional().describe('Local path to an .eml or .json email payload'),
        from: z.string().optional().describe('Sender header if passing structured fields'),
        to: z.string().optional().describe('Recipient alias address if passing structured fields'),
        subject: z.string().optional().describe('Email subject if passing structured fields'),
        text: z.string().optional().describe('Plain-text body if passing structured fields'),
        html: z.string().optional().describe('HTML body if passing structured fields'),
        date: z.string().optional().describe('Email date header or ISO timestamp'),
        project: z
          .string()
          .optional()
          .describe('Fallback project name if recipient alias cannot be matched'),
      },
    },
    async (args) => {
      try {
        let result;
        if (args.filePath) {
          const content = fs.readFileSync(args.filePath, 'utf8');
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
            }
          );
        }

        return jsonResult(result);
      } catch (error) {
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
  );

  // 8. get_spend_summary
  server.registerTool(
    'get_spend_summary',
    {
      title: 'Get monthly spend summary',
      description:
        'Return monthly spend totals, previous-month comparison, project budget cap utilization, pending approval totals, and vendor breakdown.',
      inputSchema: {
        project: z.string().optional().describe('Optional project name or slug filter'),
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/)
          .optional()
          .describe('Target month in YYYY-MM format (default current UTC month)'),
      },
    },
    async (args) => {
      try {
        const summary = repo.getSpendSummary({
          project: args.project,
          month: args.month ?? currentMonthKey(),
        });
        return jsonResult(summary);
      } catch (error) {
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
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
    }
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
          .regex(/^\d{4}-\d{2}$/)
          .describe('Month to export in YYYY-MM format'),
        outDir: z.string().min(1).describe('Output directory path for exported bundle files'),
        project: z.string().optional().describe('Optional project name filter'),
        includeBom: z
          .boolean()
          .optional()
          .describe('Prepend UTF-8 BOM to CSV for Excel compatibility (default false)'),
      },
    },
    async (args) => {
      try {
        const res = exportTaxBundle(repo, {
          month: args.month,
          outDir: args.outDir,
          project: args.project,
          includeBom: args.includeBom ?? false,
        });
        return jsonResult(res);
      } catch (error) {
        return jsonResult(
          { error: error instanceof Error ? error.message : String(error) },
          true
        );
      }
    }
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
