import { resolve } from 'node:path';

const env = process.env;
const publicOrigin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:5173').origin;
const isLocal = ['localhost', '127.0.0.1'].includes(new URL(publicOrigin).hostname);

export type Config = typeof config;
export const config = {
  port: Number(env.PORT || 3000),
  publicOrigin,
  secureCookies: publicOrigin.startsWith('https:'),
  /** Needed once to create the account, so a stranger can't claim a fresh server. */
  setupToken: env.SETUP_TOKEN || (isLocal ? 'dev' : null),
  dataDir: resolve(env.DATA_DIR || '../../.dev-data'),
  backupDir: resolve(env.BACKUP_DIR || '../../.dev-data/backups'),
  migrationsDir: resolve(env.MIGRATIONS_DIR || 'migrations'),
  webDir: env.WEB_DIR ? resolve(env.WEB_DIR) : null,
  ntfy: env.NTFY_URL && env.NTFY_TOPIC && env.NTFY_TOKEN
    ? { url: env.NTFY_URL, publicUrl: env.NTFY_PUBLIC_URL || env.NTFY_URL, topic: env.NTFY_TOPIC, token: env.NTFY_TOKEN }
    : null,
};
