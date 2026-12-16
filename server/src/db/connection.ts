import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

let instance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (instance) return instance;

  const dbDir = path.dirname(env.RESOLVED_DB_PATH);
  fs.mkdirSync(dbDir, { recursive: true });

  const db = new Database(env.RESOLVED_DB_PATH);
  // Single-file DELETE journal mode guarantees clean persistence across container/JuiceFS snapshots
  db.pragma('journal_mode = DELETE');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  instance = db;
  logger.info('SQLite database connected', { path: env.RESOLVED_DB_PATH });
  return db;
}

export function withTransaction<T>(fn: (db: Database.Database) => T): T {
  const db = getDb();
  const tx = db.transaction(() => fn(db));
  return tx();
}

export function closeDb(): void {
  if (instance) {
    instance.close();
    instance = null;
    logger.info('SQLite database closed');
  }
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
