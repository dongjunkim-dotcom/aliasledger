import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../templates/cloudflare-worker/worker.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';
import { evaluateSpendApproval } from '../src/core/policy.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('notification delivery', () => {
  it('bounds a stalled webhook and preserves committed approval state', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-notification-'));
    const conn = openLedgerDatabase(dir);
    const repo = new LedgerRepository(conn.db);
    const endpoint = http.createServer((_req, _res) => {});
    await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
    const port = (endpoint.address() as { port: number }).port;
    try {
      repo.setConfig({ webhookUrl: `http://127.0.0.1:${port}/private-notification` });
      const started = Date.now();
      const result = await evaluateSpendApproval(repo, {
        project: 'project',
        vendor: 'Vendor',
        description: 'Review',
        amountCents: 100,
      });
      expect(Date.now() - started).toBeLessThan(8000);
      expect(result.notifications[0]?.ok).toBe(false);
      expect(repo.getApprovalByIdOrRef(result.approval.id)?.status).toBe('pending');
      expect(JSON.stringify(result.notifications)).not.toContain('private-notification');
      expect(() => repo.setConfig({ webhookUrl: 'http://public.example.com/hook' })).toThrow(
        'HTTPS',
      );
    } finally {
      endpoint.closeAllConnections();
      await new Promise<void>((resolve) => endpoint.close(() => resolve()));
      conn.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('redacts errors and supplies timeout and redirect policy to each channel', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-notification-'));
    const conn = openLedgerDatabase(dir);
    const repo = new LedgerRepository(conn.db);
    try {
      repo.setConfig({
        webhookUrl: 'https://example.com/private-path',
        slackWebhookUrl: 'https://example.com/slack-private',
        telegramBotToken: 'test-token',
        telegramChatId: 'test-chat',
      });
      const result = await evaluateSpendApproval(
        repo,
        { project: 'project', vendor: 'Vendor', description: 'Review', amountCents: 100 },
        {
          fetchFn: async (url, init) => {
            expect(init?.signal).toBeInstanceOf(AbortSignal);
            expect(init?.redirect).toBe('error');
            throw new Error(url);
          },
        },
      );
      expect(result.notifications).toHaveLength(3);
      expect(JSON.stringify(result.notifications)).not.toMatch(/private|test-token|example.com/);
    } finally {
      conn.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Cloudflare forwarding', () => {
  const env = {
    FORWARD_TO: 'inbox@example.com',
    ALIASLEDGER_INGEST_URL: 'https://ledger.example.com/api/ingest',
    ALIASLEDGER_INGEST_TOKEN: 'test-token',
  };
  function message(raw = 'Subject: Receipt\r\n\r\nTotal paid: $10.00') {
    const bytes = new TextEncoder().encode(raw);
    return {
      to: 'project.vendor@example.com',
      rawSize: bytes.length,
      raw: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      }),
      forward: vi.fn(async () => {}),
    };
  }
  it('forwards first and posts complete MIME with a bearer header and deadline', async () => {
    const mail = message();
    const fetch = vi.fn(async (_url, init) => {
      expect(mail.forward).toHaveBeenCalledWith(env.FORWARD_TO);
      expect(init.headers.authorization).toBe('Bearer test-token');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.redirect).toBe('error');
      expect(JSON.parse(init.body).rawEml).toContain('Subject: Receipt\r\n');
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetch);
    await worker.email(mail, env);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it.each(['network', 'http', 'oversize', 'missing-token', 'invalid-url'])(
    'keeps email forwarding on %s ingest failures',
    async (failure) => {
      const mail = message(failure === 'oversize' ? 'a'.repeat(128 * 1024 + 1) : undefined);
      const fetch = vi.fn(async () => {
        if (failure === 'network') throw new Error('secret request URL');
        return new Response(null, { status: 503 });
      });
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal('fetch', fetch);
      await worker.email(mail, {
        ...env,
        ...(failure === 'missing-token' ? { ALIASLEDGER_INGEST_TOKEN: undefined } : {}),
        ...(failure === 'invalid-url'
          ? { ALIASLEDGER_INGEST_URL: 'http://ledger.example.com' }
          : {}),
      });
      expect(mail.forward).toHaveBeenCalledOnce();
      if (['oversize', 'missing-token', 'invalid-url'].includes(failure))
        expect(fetch).not.toHaveBeenCalled();
      expect(JSON.stringify(log.mock.calls)).not.toContain('secret request URL');
    },
  );
  it('cancels an oversized raw stream even when the declared size is small', async () => {
    const cancel = vi.fn();
    const mail = {
      ...message(),
      rawSize: 1,
      raw: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new Uint8Array(128 * 1024 + 1));
        },
        cancel,
      }),
    };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await worker.email(mail, env);
    expect(cancel).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(mail.forward).toHaveBeenCalled();
  });
  it('reports missing forwarding configuration instead of silently dropping mail', async () => {
    await expect(worker.email(message(), { FORWARD_TO: '' })).rejects.toThrow('FORWARD_TO');
  });
});
