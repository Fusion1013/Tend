import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { uuidv7 } from '@tend/core';
import * as schema from './schema.ts';

export type Db = ReturnType<typeof openDb>;

export function openDb(dataDir: string, migrationsDir: string) {
  mkdirSync(dataDir, { recursive: true });
  // The API and worker start together. The migrator checks what to do before it locks the database, so
  // without this lock both would run the same migration. The lock ends with the process, also in a crash.
  const lock = new Database(join(dataDir, 'startup-lock.db'), { timeout: 60_000 });
  try {
    lock.exec('BEGIN EXCLUSIVE');
    const sqlite = new Database(join(dataDir, 'tend.db'));
    sqlite.pragma('busy_timeout = 5000');
    sqlite.pragma('journal_mode = WAL');
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: migrationsDir });
    return db;
  } finally {
    lock.close();
  }
}

export function getMeta(db: Pick<Db, 'select'>, key: string): string | undefined {
  return db.select().from(schema.meta).where(eq(schema.meta.key, key)).get()?.value;
}

/** Creates the value on first use. Safe when the API and worker start together. */
export function getOrCreateMeta(db: Db, key: string, create: () => string): string {
  const existing = getMeta(db, key);
  if (existing !== undefined) return existing;
  db.insert(schema.meta).values({ key, value: create() }).onConflictDoNothing().run();
  return getMeta(db, key)!;
}

/** Changes when the database is replaced (restore), which tells clients to re-upload what they hold. */
export const getEpoch = (db: Db): string => getOrCreateMeta(db, 'epoch', uuidv7);

/** Must run inside the transaction that writes the row, so seq order equals commit order. */
export function nextSeq(tx: Pick<Db, 'insert'>): number {
  const row = tx.insert(schema.meta).values({ key: 'seq', value: '1' })
    .onConflictDoUpdate({ target: schema.meta.key, set: { value: sql`cast(${schema.meta.value} as integer) + 1` } })
    .returning().get();
  return Number(row.value);
}
