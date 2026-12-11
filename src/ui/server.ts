import http from 'node:http';
import crypto from 'node:crypto';
import { ZodError } from 'zod';
import { containedOutputDir, InputError, MAX_EMAIL_BYTES } from '../core/validation.js';
import path from 'node:path';
import { issueAlias } from '../core/alias.js';
import { ingestEmail, parseRawEml } from '../core/email-parser.js';
import { exportTaxBundle } from '../core/exporter.js';
import { formatMonthDelta, formatMonthLabel } from '../core/format.js';
import { openLedgerDatabase } from '../db/connection.js';
import { currentMonthKey, LedgerRepository } from '../db/repository.js';
import type { AliasMode } from '../db/types.js';
import { ALIASLEDGER_VERSION } from '../version.js';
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

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_EMAIL_BYTES) {
        req.pause();
        reject(new InputError('Request body exceeds 1 MiB', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => reject(new InputError('Unable to read request body')));
    req.on('aborted', () => reject(new InputError('Request was aborted')));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const value: unknown = raw.trim() ? JSON.parse(raw) : {};
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        resolve(value as Record<string, unknown>);
      } catch {
        reject(new InputError('Body must be a JSON object'));
      }
    });
  });
}

function tokenMatches(received: string, expected: string): boolean {
  const hash = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(hash(received), hash(expected));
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
  if (host !== '127.0.0.1') throw new InputError('UI host must be 127.0.0.1');
  const port = options.port ?? 4310;
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new InputError('Port must be an integer from 0 to 65535');
  const conn = openLedgerDatabase(options.dataDir);
  const repo = new LedgerRepository(conn.db);
  const csrfToken = crypto.randomBytes(32).toString('hex');
  const cspNonce = crypto.randomBytes(32).toString('hex');
  const requiredToken = process.env['ALIASLEDGER_INGEST_TOKEN'];
  const html = renderDashboardHtml(csrfToken, cspNonce);
  let actualPort = port;

  const server = http.createServer({ maxHeaderSize: 16 * 1024 }, async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader(
      'content-security-policy',
      "default-src 'none'; script-src 'nonce-" +
        cspNonce +
        "'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    try {
      const allowedHosts = new Set([`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]);
      const allowedOrigins = new Set([
        `http://127.0.0.1:${actualPort}`,
        `http://localhost:${actualPort}`,
      ]);
      if (!req.headers.host || !allowedHosts.has(req.headers.host))
        throw new InputError('Host is not allowed', 403);
      if (req.headers.origin && !allowedOrigins.has(req.headers.origin))
        throw new InputError('Origin is not allowed', 403);
      if (req.headers['sec-fetch-site'] === 'cross-site')
        throw new InputError('Cross-site request is not allowed', 403);
      const reqUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
      const pathname = reqUrl.pathname;
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'POST') throw new InputError('Method not allowed', 405);
      if (method === 'POST') {
        if (
          (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() !==
          'application/json'
        )
          throw new InputError('Content-Type must be application/json', 415);
        if (Number(req.headers['content-length'] ?? 0) > MAX_EMAIL_BYTES)
          throw new InputError('Request body exceeds 1 MiB', 413);
        if (pathname === '/api/ingest') {
          if (!requiredToken)
            throw new InputError(
              'HTTP ingest is disabled; configure ALIASLEDGER_INGEST_TOKEN',
              503,
            );
          if (!tokenMatches(req.headers.authorization ?? '', 'Bearer ' + requiredToken))
            throw new InputError('Unauthorized', 401);
        } else if (!tokenMatches(String(req.headers['x-aliasledger-csrf'] ?? ''), csrfToken)) {
          throw new InputError('Missing or invalid dashboard request token', 403);
        }
      }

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
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/dashboard') {
        const config = repo.getConfig();
        const monthParam = reqUrl.searchParams.get('month');
        const month = monthParam ?? currentMonthKey(new Date(), config.timezone);
        const summary = repo.getSpendSummary({ month });
        const allApprovals = repo.listApprovals({ status: 'all', limit: 50 });
        const pendingApprovals = repo.listApprovals({ status: 'pending' });
        const recentDecisions = allApprovals.filter((a) => a.status !== 'pending').slice(0, 12);
        const upcomingRenewals = repo.listUpcomingRenewals(14);
        const aliases = repo.listAliases({ status: 'all' });
        const receipts = repo.listReceipts({ month, limit: 100 });
        const recentOtps = repo.listRecentOtps(12);
        const policies = repo.listPolicies();

        sendJson(res, 200, {
          monthLabel: formatMonthLabel(summary.month),
          monthDeltaLabel: summary.currency
            ? formatMonthDelta(summary.totalSpentCents!, summary.previousMonthTotalSpentCents!)
            : 'Totals shown separately by currency',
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
            timezone: config.timezone,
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
        if (body['mode'] !== undefined && body['mode'] !== 'plus' && body['mode'] !== 'domain')
          throw new InputError('Invalid alias mode');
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
        const tz = repo.getConfig().timezone;
        const month =
          typeof body['month'] === 'string' ? body['month'] : currentMonthKey(new Date(), tz);
        const project = typeof body['project'] === 'string' ? body['project'] : undefined;
        const outDir = containedOutputDir(path.join(conn.dataDir, 'exports'), crypto.randomUUID());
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
        const body = await readJsonBody(req);
        const result = ingestEmail(
          repo,
          typeof body['rawEml'] === 'string'
            ? {
                ...parseRawEml(body['rawEml']),
                ...(typeof body['to'] === 'string' ? { to: body['to'] } : {}),
              }
            : {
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
          },
        );
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const status =
        error instanceof InputError
          ? error.status
          : error instanceof ZodError || error instanceof URIError
            ? 400
            : 500;
      if (status === 413) res.setHeader('connection', 'close');
      sendJson(res, status, {
        error:
          error instanceof InputError
            ? error.message
            : error instanceof URIError
              ? 'Invalid URL encoding'
              : error instanceof ZodError
                ? 'Invalid email fields'
                : 'Unable to complete request',
      });
    }
  });

  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve());
    });
  } catch (error) {
    conn.close();
    throw error;
  }
  const addr = server.address();
  actualPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    host,
    port: actualPort,
    dataDir: conn.dataDir,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      conn.close();
    },
  };
}
