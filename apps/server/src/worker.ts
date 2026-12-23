import { setTimeout as sleep } from 'node:timers/promises';
import { backupIfNeeded } from './backup.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { planLaundry } from './laundry.ts';
import { planReminders } from './reminders.ts';
import { recoverJobs, runDueJobs } from './notify.ts';

const db = openDb(config.dataDir, config.migrationsDir);
let running = true;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { running = false; });

recoverJobs(db);
console.log('Tend worker started');
let nextBackupCheck = 0;
while (running) {
  try {
    planReminders(db, config);
    planLaundry(db, config);
    await runDueJobs(db, config);
    if (Date.now() >= nextBackupCheck) {
      nextBackupCheck = Date.now() + 10 * 60_000;
      const file = backupIfNeeded(db, config.backupDir);
      if (file) console.log(`Backup written: ${file}`);
    }
  } catch (e) {
    console.error('Worker error, continuing:', e);
  }
  await sleep(1000);
}
