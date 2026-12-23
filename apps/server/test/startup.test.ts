import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const dbModule = new URL('../src/db.ts', import.meta.url).href;
const migrations = join(import.meta.dirname, '../migrations');

/** Resolves to the error output, which is empty when the database opened. */
function start(dataDir: string, at: number): Promise<string> {
  const code = `import { openDb } from ${JSON.stringify(dbModule)};
    while (Date.now() < ${at}); // everyone opens at the same moment
    openDb(${JSON.stringify(dataDir)}, ${JSON.stringify(migrations)});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code]);
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((resolve) => child.on('close', (exit) => resolve(exit === 0 ? '' : err)));
}

it('lets the API and worker start together while the database needs an upgrade', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tend-start-'));
  try {
    for (let round = 0; round < 3; round++) {
      const at = Date.now() + 1500;
      const results = await Promise.all([1, 2, 3, 4].map(() => start(join(dir, String(round)), at)));
      expect(results).toEqual(['', '', '', '']);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
