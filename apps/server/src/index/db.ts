import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Bump when the derived schema or normalization rules change to force a rebuild. */
export const INDEX_VERSION = '1';

export type DB = DatabaseSync;

export function openDb(dataDir: string): DB {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'index.db'));
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  db.exec(schema);
  const v = db.prepare('SELECT value FROM meta WHERE key = ?').get('index_version') as { value: string } | undefined;
  if (v?.value !== INDEX_VERSION) {
    resetDb(db);
    db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run('index_version', INDEX_VERSION);
  }
  return db;
}

export function resetDb(db: DB): void {
  db.exec(`
    DELETE FROM commits; DELETE FROM runs; DELETE FROM host_revs; DELETE FROM changes;
    DELETE FROM change_summary; DELETE FROM metrics; DELETE FROM meta WHERE key <> 'index_version';
  `);
}

export function getMeta(db: DB, key: string): string | undefined {
  return (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(key, value);
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
