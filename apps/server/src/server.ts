import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';

const db = openDb(config.dataDir, config.migrationsDir);
const server = serve({ fetch: createApp(db, config).fetch, port: config.port }, () =>
  console.log(`Tend API on port ${config.port}, for ${config.publicOrigin}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref(); // don't wait on idle keep-alive connections
  });
}
