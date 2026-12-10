import http from 'node:http';
import path from 'node:path';
import { issueAlias } from '../core/alias.js';
import { ingestEmail } from '../core/email-parser.js';
import { exportTaxBundle } from '../core/exporter.js';
import { formatMonthDelta, formatMonthLabel } from '../core/format.js';
import { openLedgerDatabase } from '../db/connection.js';
import { currentMonthKey, LedgerRepository } from '../db/repository.js';
import type { AliasMode } from '../db/types.js';
import { ALIASLEDGER_VERSION } from '../mcp/server.js';
import { renderDashboardHtml } from './html.js';

export interface StartUiServerOptions {
  dataDir?: string;
  host?: string;
  port?: number;
}

export interface UiServerHandle {
  url: string;
  host: string;
  port: number;
  dataDir: string;
  close(): Promise<void>;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error('Request body exceeds 2MB limit');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

export async function startUiServer(options: StartUiServerOptions = {}): Promise<UiServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4310;
  const conn = openLedgerDatabase(options.dataDir);
  const repo = new LedgerRepository(conn.db);
  const html = renderDashboardHtml();

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
      const pathname = reqUrl.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          version: ALIASLEDGER_VERSION,
          dataDir: conn.dataDir,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/dashboard') {
        const monthParam = reqUrl.searchParams.get('month');
        const month =
          monthParam && /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : currentMonthKey();
        const summary = repo.getSpendSummary({ month });
        const allApprovals = repo.listApprovals({ status: 'all', limit: 50 });
        const pendingApprovals = allApprovals.filter((a) => a.status === 'pending');
        const recentDecisions = allApprovals.filter((a) => a.status !== 'pending').slice(0, 12);
        const upcomingRenewals = repo.listUpcomingRenewals(14);
        const aliases = repo.listAliases({ status: 'all' });
        const receipts = repo.listReceipts({ month, limit: 100 });
        const recentOtps = repo.listRecentOtps(12);
        const policies = repo.listPolicies();
        const config = repo.getConfig();

        sendJson(res, 200, {
          monthLabel: formatMonthLabel(summary.month),
          monthDeltaLabel: formatMonthDelta(
            summary.totalSpentCents,
            summary.previousMonthTotalSpentCents
          ),
          summary,
          pendingApprovals,
          recentDecisions,
          upcomingRenewals,
          aliases,
          receipts,
          recentOtps,
          policies,
          config: {
            aliasMode: config.aliasMode,
            baseEmail: config.baseEmail,
            customDomain: config.customDomain,
            defaultCurrency: config.defaultCurrency,
          },
        });
        return;
      }

      const approvalMatch = /^\/api\/approvals\/([^/]+)\/(approve|deny)$/.exec(pathname);
      if (method === 'POST' && approvalMatch && approvalMatch[1] && approvalMatch[2]) {
        const ref = decodeURIComponent(approvalMatch[1]);
        const action = approvalMatch[2] === 'approve' ? 'approved' : 'denied';
        const body = await readJsonBody(req);
        const reason = typeof body['reason'] === 'string' ? body['reason'] : undefined;
        const decided = repo.decideApproval(ref, action, {
          reason,
          decidedBy: 'local-ui',
        });
        sendJson(res, 200, { approval: decided });
        return;
      }

      if (method === 'POST' && pathname === '/api/aliases') {
        const body = await readJsonBody(req);
        const project = typeof body['project'] === 'string' ? body['project'] : '';
        const vendor = typeof body['vendor'] === 'string' ? body['vendor'] : '';
        const purpose = typeof body['purpose'] === 'string' ? body['purpose'] : undefined;
        const mode =
          body['mode'] === 'plus' || body['mode'] === 'domain'
            ? (body['mode'] as AliasMode)
            : undefined;
        const created = issueAlias(repo, { project, vendor, purpose, mode });
        sendJson(res, 201, created);
        return;
      }

      const revokeMatch = /^\/api\/aliases\/([^/]+)\/revoke$/.exec(pathname);
      if (method === 'POST' && revokeMatch && revokeMatch[1]) {
        const target = decodeURIComponent(revokeMatch[1]);
        const revoked = repo.revokeAlias(target);
        if (!revoked) {
          sendJson(res, 404, { error: `Alias "${target}" not found` });
          return;
        }
        sendJson(res, 200, { alias: revoked });
        return;
      }

      if (method === 'POST' && pathname === '/api/export') {
        const body = await readJsonBody(req);
        const month =
          typeof body['month'] === 'string' && /^\d{4}-\d{2}$/.test(body['month'])
            ? body['month']
            : currentMonthKey();
        const project = typeof body['project'] === 'string' ? body['project'] : undefined;
        const outDir = path.join(conn.dataDir, 'exports', month);
        const exported = exportTaxBundle(repo, {
          month,
          outDir,
          project,
          includeBom: true,
        });
        sendJson(res, 200, exported);
        return;
      }

      if (method === 'POST' && pathname === '/api/ingest') {
        const requiredToken = process.env['ALIASLEDGER_INGEST_TOKEN'];
        if (requiredToken) {
          const authHeader = req.headers['authorization'] ?? '';
          if (authHeader !== `Bearer ${requiredToken}`) {
            sendJson(res, 401, { error: 'Unauthorized ingest token' });
            return;
          }
        }
        const body = await readJsonBody(req);
        const result = ingestEmail(
          repo,
          {
            from: typeof body['from'] === 'string' ? body['from'] : undefined,
            to: typeof body['to'] === 'string' ? body['to'] : undefined,
            subject: typeof body['subject'] === 'string' ? body['subject'] : undefined,
            date: typeof body['date'] === 'string' ? body['date'] : undefined,
            messageId: typeof body['messageId'] === 'string' ? body['messageId'] : undefined,
            text: typeof body['text'] === 'string' ? body['text'] : undefined,
            html: typeof body['html'] === 'string' ? body['html'] : undefined,
          },
          {
            project: typeof body['project'] === 'string' ? body['project'] : undefined,
            source: 'webhook',
          }
        );
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      sendJson(res, 400, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    host,
    port: actualPort,
    dataDir: conn.dataDir,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      conn.close();
    },
  };
}
