import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

// Run against a locally installed tarball, not the source tree.
const packageDir = path.resolve(process.argv[2] ?? 'tmp-package-smoke/node_modules/aliasledger');
const cli = path.join(packageDir, 'dist/cli/index.js');
assert.ok(fs.existsSync(cli), 'Install the tarball before running the package smoke test');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-package-'));
const dataDir = path.join(work, 'ledger');
const children = [];
const run = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, [cli, ...args, '--data-dir', dataDir, '--json'], {
      encoding: 'utf8',
      timeout: 20000,
    }),
  );
const start = (...args) => {
  const child = spawn(process.execPath, [cli, ...args, '--data-dir', dataDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.resume();
  children.push(child);
  return child;
};
try {
  assert.equal(
    (await import(pathToFileURL(path.join(packageDir, 'dist/index.js')).href)).ALIASLEDGER_VERSION,
    '0.1.0',
  );
  assert.equal(run('demo').projects, 3);
  assert.equal(run('summary').totalSpentCents, 15340);
  assert.ok(run('trials', '--days', '14').length > 0);
  const exported = run('export', '--out', path.join(work, 'bundle'));
  assert.ok(fs.existsSync(exported.csvPath));

  const ui = start('ui', '--port', '0');
  const lines = createInterface({ input: ui.stdout });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('UI startup timed out')), 10000);
    lines.on('line', (line) => {
      const match = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(line);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    ui.once('error', reject);
  });
  assert.equal((await (await fetch(url + '/api/health')).json()).ok, true);
  const html = await (await fetch(url)).text();
  assert.ok(html.includes('nonce="'));
  assert.equal((await (await fetch(url + '/api/dashboard')).json()).summary.totalSpentCents, 15340);

  const mcp = start('mcp');
  const protocol = createInterface({ input: mcp.stdout });
  const waiting = new Map();
  const stdoutErrors = [];
  protocol.on('line', (line) => {
    try {
      const message = JSON.parse(line);
      assert.equal(message.jsonrpc, '2.0');
      waiting.get(message.id)?.(message);
    } catch (error) {
      stdoutErrors.push(error.message);
    }
  });
  let id = 0;
  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => reject(new Error('MCP request timed out: ' + method)), 10000);
      waiting.set(requestId, (message) => {
        clearTimeout(timer);
        waiting.delete(requestId);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      });
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n');
    });
  assert.equal(
    (
      await call('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'local-package-smoke', version: '1.0.0' },
      })
    ).serverInfo.name,
    'aliasledger',
  );
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  assert.equal((await call('tools/list', {})).tools.length, 10);
  assert.equal(
    (await call('tools/call', { name: 'check_approval_status', arguments: { idOrRef: 'missing' } }))
      .isError,
    true,
  );
  assert.equal(
    (
      await call('tools/call', {
        name: 'request_spend_approval',
        arguments: {
          project: 'project',
          vendor: 'Vendor',
          description: 'Invalid input',
          amount: -1,
        },
      })
    ).isError,
    true,
  );
  assert.equal(
    (await call('tools/call', { name: 'get_spend_summary', arguments: {} })).isError,
    false,
  );
  assert.deepEqual(stdoutErrors, []);
  process.stdout.write(
    'Package smoke passed: library, demo, summary, trials, export, live UI, 10 MCP tools, validation errors and clean stdio\n',
  );
} finally {
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }),
  );
  fs.rmSync(work, { recursive: true, force: true });
}
