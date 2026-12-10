import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './schema.js';

export interface LedgerConnection {
  db: DatabaseSync;
  dataDir: string;
  dbPath: string;
  attachmentsDir: string;
  close(): void;
}

export function resolveDataDir(explicitDir?: string): string {
  if (explicitDir && explicitDir.trim().length > 0) {
    return path.resolve(explicitDir);
  }
  const envDir = process.env['ALIASLEDGER_DATA_DIR'];
  if (envDir && envDir.trim().length > 0) {
    return path.resolve(envDir);
  }
  return path.join(os.homedir(), '.aliasledger');
}

export function openLedgerDatabase(explicitDir?: string): LedgerConnection {
  const dataDir = resolveDataDir(explicitDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const attachmentsDir = path.join(dataDir, 'attachments');
  fs.mkdirSync(attachmentsDir, { recursive: true });

  const dbPath = path.join(dataDir, 'ledger.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);

  return {
    db,
    dataDir,
    dbPath,
    attachmentsDir,
    close() {
      db.close();
    },
  };
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set<number>(appliedRows.map((row) => Number(row.version)));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
