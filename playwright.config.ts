import { defineConfig } from '@playwright/test';

// Uses the installed Microsoft Edge, so no browser download is needed. Run `npm run build` first.
// Each file has its own server and database, so they run at the same time.
const groups = [{ name: 'tend', port: 4173 }, { name: 'game', port: 4174 }, { name: 'layout', port: 4175 }];
export default defineConfig({
  testDir: 'e2e',
  // On GitHub, Edge can need more than 15 seconds to show its first page
  timeout: process.env.CI ? 60_000 : 15_000,
  // On GitHub, also show failed tests on the run's page
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  workers: 3,
  use: { channel: 'msedge', viewport: { width: 390, height: 844 } },
  projects: groups.map(({ name, port }) => ({ name, testMatch: `${name}.spec.ts`, use: { baseURL: `http://localhost:${port}` } })),
  webServer: groups.map(({ port }) => ({ command: `node e2e/server.mjs ${port}`, url: `http://localhost:${port}/healthz`, reuseExistingServer: false })),
});
