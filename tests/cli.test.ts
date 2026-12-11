import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function runCliCmd(args: string[]): string {
  const cliEntry = path.resolve('dist/cli/index.js');
  return execFileSync(process.execPath, [cliEntry, ...args], {
    encoding: 'utf8',
  });
}

describe('CLI commands end-to-end', () => {
  it('supports init, alias, policy, demo, pending, approve, summary, trials, and export', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-cli-data-'));
    const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-cli-out-'));
    tempDirs.push(dataDir, exportDir);

    const initOut = runCliCmd([
      'init',
      '--data-dir',
      dataDir,
      '--email',
      'ops@example.com',
      '--monthly-cap',
      '200',
      '--auto-approve-under',
      '10',
    ]);
    expect(initOut).toContain('Initialized AliasLedger');
    expect(initOut).not.toContain('!');

    const aliasOut = runCliCmd([
      'alias',
      'create',
      '--data-dir',
      dataDir,
      '--project',
      'tilltest',
      '--vendor',
      'Namecheap',
      '--json',
    ]);
    const aliasJson = JSON.parse(aliasOut) as { alias: { address: string } };
    expect(aliasJson.alias.address).toBe('ops+tilltest-namecheap@example.com');

    const policyOut = runCliCmd([
      'policy',
      'set',
      '--data-dir',
      dataDir,
      '--project',
      'tilltest',
      '--monthly-cap',
      '150',
      '--auto-approve-under',
      '20',
    ]);
    expect(policyOut).toContain('Updated policy for tilltest');

    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-cli-demo-'));
    tempDirs.push(demoDir);
    const demoOut = runCliCmd(['demo', '--data-dir', demoDir, '--json']);
    const demoSummary = JSON.parse(demoOut) as { projects: number; aliases: number };
    expect(demoSummary.projects).toBe(3);
    expect(demoSummary.aliases).toBe(8);

    const pendingJson = JSON.parse(
      runCliCmd(['pending', '--data-dir', demoDir, '--json']),
    ) as Array<{ refCode: string }>;
    expect(pendingJson.length).toBe(2);

    const approveOut = runCliCmd([
      'approve',
      pendingJson[0]!.refCode,
      '--data-dir',
      demoDir,
      '--reason',
      'CLI verified',
    ]);
    expect(approveOut).toContain('approved');

    const summaryOut = runCliCmd(['summary', '--data-dir', demoDir]);
    expect(summaryOut).toContain('tilltest');

    const trialsOut = runCliCmd(['trials', '--data-dir', demoDir]);
    expect(trialsOut).toContain('Sentry');
    expect(trialsOut).toContain('Fly.io');

    const uninitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-cli-uninit-'));
    tempDirs.push(uninitDir);
    expect(() =>
      runCliCmd([
        'alias',
        'create',
        '--data-dir',
        uninitDir,
        '--project',
        'app',
        '--vendor',
        'Stripe',
      ]),
    ).toThrow();
    const explicitAlias = JSON.parse(
      runCliCmd([
        'alias',
        'create',
        '--data-dir',
        uninitDir,
        '--project',
        'app',
        '--vendor',
        'Stripe',
        '--email',
        'me@example.com',
        '--json',
      ]),
    ) as { alias: { address: string } };
    expect(explicitAlias.alias.address).toBe('me+app-stripe@example.com');

    const month = new Date().toISOString().slice(0, 7);
    const exportJson = JSON.parse(
      runCliCmd(['export', '--data-dir', demoDir, '--month', month, '--out', exportDir, '--json']),
    ) as { csvPath: string; receiptCount: number };
    expect(exportJson.receiptCount).toBeGreaterThan(0);
    expect(fs.existsSync(exportJson.csvPath)).toBe(true);
  }, 30000);
});
