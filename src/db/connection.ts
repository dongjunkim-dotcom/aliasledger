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
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const attachmentsDir = path.join(dataDir, 'attachments');
  fs.mkdirSync(attachmentsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dataDir, 'inbox'), { recursive: true, mode: 0o700 });

  const dbPath = path.join(dataDir, 'ledger.db');
  if (fs.existsSync(dbPath) && fs.lstatSync(dbPath).isSymbolicLink())
    throw new Error('Database must not be a symbolic link');
  fs.closeSync(fs.openSync(dbPath, 'a', 0o600));
  if (process.platform !== 'win32') fs.chmodSync(dbPath, 0o600);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');

    runMigrations(db);
  } catch (error) {
    db.close();
    throw error;
  }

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
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

    const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{
      version: number;
    }>;
    const applied = new Set<number>(appliedRows.map((row) => Number(row.version)));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) {
        continue;
      }
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
