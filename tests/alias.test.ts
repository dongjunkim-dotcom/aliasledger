import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { issueAlias, parseAliasHintFromAddress } from '../src/core/alias.js';
import { openLedgerDatabase } from '../src/db/connection.js';
import { LedgerRepository } from '../src/db/repository.js';

const tempDirs: string[] = [];

function createTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aliasledger-alias-test-'));
  tempDirs.push(dir);
  const conn = openLedgerDatabase(dir);
  const repo = new LedgerRepository(conn.db);
  return { conn, repo };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('alias issuance and lifecycle', () => {
  it('issues zero-setup plus-addressing aliases and strips pre-existing plus tags', () => {
    const { conn, repo } = createTempRepo();
    try {
      repo.setConfig({
        aliasMode: 'plus',
        baseEmail: 'builder+oldtag@gmail.com',
      });

      const first = issueAlias(repo, {
        project: 'TillTest',
        vendor: 'Namecheap',
        purpose: 'Domain registration',
      });

      expect(first.reused).toBe(false);
      expect(first.alias.mode).toBe('plus');
      expect(first.alias.address).toBe('builder+tilltest-namecheap@gmail.com');
      expect(first.alias.status).toBe('active');

      // Default reuseExisting returns the same active alias
      const second = issueAlias(repo, {
        project: 'tilltest',
        vendor: 'Namecheap',
      });
      expect(second.reused).toBe(true);
      expect(second.alias.id).toBe(first.alias.id);

      // reuseExisting: false appends deterministic numeric suffix
      const third = issueAlias(repo, {
        project: 'tilltest',
        vendor: 'Namecheap',
        reuseExisting: false,
      });
      expect(third.reused).toBe(false);
      expect(third.alias.address).toBe('builder+tilltest-namecheap-2@gmail.com');
    } finally {
      conn.close();
    }
  });

  it('issues custom catch-all domain aliases, lists, and revokes cleanly', () => {
    const { conn, repo } = createTempRepo();
    try {
      repo.setConfig({
        aliasMode: 'domain',
        customDomain: 'alias.example.org',
      });

      const issued = issueAlias(repo, {
        project: 'northstar',
        vendor: 'Fly.io',
      });
      expect(issued.alias.mode).toBe('domain');
      expect(issued.alias.address).toBe('northstar.fly-io@alias.example.org');

      expect(repo.listAliases({ project: 'northstar', status: 'active' })).toHaveLength(1);

      const revoked = repo.revokeAlias(issued.alias.address);
      expect(revoked?.status).toBe('revoked');
      expect(revoked?.revokedAt).toBeTruthy();

      expect(repo.listAliases({ project: 'northstar', status: 'active' })).toHaveLength(0);
      expect(repo.listAliases({ project: 'northstar', status: 'revoked' })).toHaveLength(1);
    } finally {
      conn.close();
    }
  });

  it('parses project and vendor hints from both plus and domain aliases', () => {
    expect(parseAliasHintFromAddress('you+tilltest-namecheap@gmail.com')).toEqual({
      projectSlug: 'tilltest',
      vendorSlug: 'namecheap',
    });
    expect(parseAliasHintFromAddress('northstar.resend@alias.example.org')).toEqual({
      projectSlug: 'northstar',
      vendorSlug: 'resend',
    });
  });
});
