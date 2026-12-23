import { config } from './config.ts';
import { restore } from './backup.ts';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node dist/restore.js <backup file>');
  process.exit(1);
}
const { previous } = restore(file, config.dataDir);
console.log(`Restored ${file}.${previous ? ` The previous database is kept as ${previous}.` : ''}`);
