import { expect, test } from '@playwright/test';
import { PASSWORD, button, device, go, shot, sync } from './helpers.ts';

const LONG = 'with a name that is far too long to fit on one line of a phone';

test('long lists and names never make a page wider than the phone', async ({ browser }) => {
  // Not isMobile: a page that is too wide would zoom out and hide its own width
  const phone = await device(browser);
  await phone.getByLabel('Setup code').fill('e2e-code');
  await phone.getByLabel('Password').fill(PASSWORD);
  await button(phone, 'Create account').click();
  await expect(phone.getByRole('navigation')).toBeVisible();
  // Sent in one request, because filling in the form 12 times is too slow for GitHub's machine
  await phone.evaluate(async (long) => {
    const at = Date.now();
    const id = (n: number) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    const row = (table: string, n: number, data: object) => ({ op: 'upsert', table, data: { id: id(n), createdAt: at, updatedAt: at, deletedAt: null, ...data } });
    const task = (n: number, data: object) => row('trackable', n, {
      icon: '', roomId: null, scheduleType: 'interval', intervalDays: 7, dueWindowPct: 0.15, seasonal: null, effort: 'S', pausedUntil: null, archived: false, ...data });
    const plants = Array.from({ length: 12 }, (_, i) => [
      row('plant', 100 + i, { name: i === 0 ? `Plant ${long}` : `Windowsill plant ${i + 1}`, speciesId: null, roomId: null, potType: 'normal', notes: '' }),
      task(200 + i, { module: 'plants', kind: 'watering', title: 'Water', plantId: id(100 + i) }),
    ]).flat();
    const res = await fetch('/api/sync/push', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ops: [...plants, task(300, { module: 'cleaning', kind: 'chore', title: `Chore ${long}` })] }) });
    if (!res.ok) throw new Error(await res.text());
  }, LONG);
  await sync(phone);
  await expect(phone.getByText(`Chore ${LONG}`)).toBeVisible();
  await expect(phone.getByText('12 plants are thirsty')).toBeVisible();

  for (const width of [320, 390]) {
    await phone.setViewportSize({ width, height: 844 });
    for (const page of ['today', 'home', 'plants', 'food', 'settings']) {
      await go(phone, page);
      const content = await phone.evaluate(() => document.documentElement.scrollWidth);
      expect.soft(content, `${page} at ${width}px`).toBeLessThanOrEqual(width);
      if (page === 'today') await shot(phone, `layout-today-${width}`);
    }
  }
});
