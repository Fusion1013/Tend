import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@tend/core';
import type { Db } from './db.ts';

const NAME = /^tend-(\d{4}-\d{2}-\d{2})\.db$/;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Keeps the newest 7, plus the newest of each of the 4 weeks before those. */
export function toKeep(names: string[]): Set<string> {
  const sorted = names.filter((n) => NAME.test(n)).sort().reverse();
  const keep = new Set(sorted.slice(0, 7));
  const weeks = new Set<number>();
  for (const n of sorted.slice(7)) {
    // Days since epoch, shifted so weeks start on Monday
    const week = Math.floor((Date.parse(NAME.exec(n)![1]!) / 86_400_000 + 3) / 7);
    if (weeks.size < 4 && !weeks.has(week)) {
      weeks.add(week);
      keep.add(n);
    }
  }
  return keep;
}

/** One consistent snapshot per day. Does nothing when today's already exists. */
export function backupIfNeeded(db: Db, dir: string, now = new Date()): string | null {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `tend-${day(now)}.db`);
  if (existsSync(target)) return null;
  const tmp = `${target}.tmp`;
  rmSync(tmp, { force: true });
  db.run(sql`vacuum into ${tmp}`);
  renameSync(tmp, target);
  const names = readdirSync(dir).filter((n) => NAME.test(n));
  const keep = toKeep(names);
  for (const n of names) if (!keep.has(n)) rmSync(join(dir, n));
  return target;
}

/** Stop the app and worker first. The current database is kept next to the restored one. */
export function restore(backupFile: string, dataDir: string): { previous: string | null } {
  const check = new Database(backupFile, { readonly: true, fileMustExist: true });
  let result: unknown;
  try {
    result = check.pragma('integrity_check', { simple: true });
  } finally {
    check.close();
  }
  if (result !== 'ok') throw new Error(`Backup is damaged: ${result}`);

  mkdirSync(dataDir, { recursive: true });
  const target = join(dataDir, 'tend.db');
  let previous: string | null = null;
  if (existsSync(target)) {
    const old = new Database(target); // folds the WAL into the main file
    old.pragma('wal_checkpoint(TRUNCATE)');
    old.close();
    previous = `${target}.before-restore-${Date.now()}`;
    renameSync(target, previous);
    for (const s of ['-wal', '-shm']) rmSync(target + s, { force: true });
  }
  copyFileSync(backupFile, target);
  // A new epoch makes every device upload what it holds that is newer than the backup.
  const db = new Database(target);
  db.prepare(`insert into meta (key, value) values ('epoch', ?) on conflict (key) do update set value = excluded.value`).run(uuidv7());
  db.close();
  return { previous };
}
