// Runs the built app on a fresh, temporary database.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = process.argv[2] ?? '4173';
Object.assign(process.env, {
  PORT: port, PUBLIC_ORIGIN: `http://localhost:${port}`, SETUP_TOKEN: 'e2e-code',
  DATA_DIR: mkdtempSync(join(tmpdir(), 'tend-e2e-')), WEB_DIR: 'apps/web/dist', MIGRATIONS_DIR: 'apps/server/migrations',
});
await import('../apps/server/dist/server.js');
