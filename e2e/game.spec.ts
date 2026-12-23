import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, addChore, button, device, errors, go, shot, signIn, sync } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let phone: Page;
let desktop: Page;
test.beforeAll(async ({ browser }) => {
  phone = await device(browser, { hasTouch: true, isMobile: true });
  await phone.getByLabel('Setup code').fill('e2e-code');
  await phone.getByLabel('Password').fill(PASSWORD);
  await button(phone, 'Create account').click();
  await addChore(phone, 'Old chore');
  desktop = await device(browser, { viewport: { width: 1280, height: 800 } });
  await signIn(desktop);
});
test.afterAll(() => { expect(errors).toEqual([]); });

const dialog = (page: Page) => page.getByRole('dialog');
const closeSheet = (page: Page) => dialog(page).getByRole('button', { name: 'Close' }).click();

test('runs a load of laundry with a timer, on both devices', async () => {
  await go(phone, 'home');
  await button(phone, 'Set up laundry').click();
  await shot(phone, '17-laundry-setup');
  await dialog(phone).getByRole('button', { name: 'Save' }).click();
  await button(phone, 'Add Towels').click();
  await dialog(phone).getByRole('button', { name: 'Start Towels' }).click();
  await shot(phone, '18-laundry');
  await dialog(phone).getByLabel('Minutes').fill('75');
  await button(phone, 'Start timer').click();
  await expect(phone.getByText(/^Washing, done at \d\d:\d\d$/)).toBeVisible();
  await expect(phone.getByText('Towels: washing, +5 XP')).toBeVisible();
  await expect(button(phone, 'Undo')).toBeVisible();
  await sync(phone);
  await sync(desktop);
  await expect(desktop.getByText(/^Washing, done at/)).toBeVisible();
  await button(desktop, 'Hung up').click();
  await expect(desktop.getByText(/^Washing, done at/)).toHaveCount(0);
  await go(desktop, 'home');
  await expect(desktop.getByText(/^Hanging, 24 h left$/)).toBeVisible();
  await button(desktop, 'Put away').click();
  await expect(desktop.getByText('The hamper is empty.')).toBeVisible();
  await button(desktop, 'Undo').click();
  await expect(desktop.getByText(/^Hanging/)).toBeVisible();
  await button(desktop, 'Put away').click();
  await sync(desktop);
  await sync(phone);
});

test('puts sheets in the hamper after changing the bed, and undoes both', async () => {
  await go(phone, 'home');
  await button(phone, 'Add a chore').click();
  await phone.getByLabel('Name').fill('Change sheets');
  await phone.getByLabel('Adds to the hamper').selectOption('Sheets');
  await button(phone, 'Add chore').click();
  await button(phone, 'Mark Change sheets done').click();
  await expect(button(phone, 'Start Sheets')).toBeVisible();
  await button(phone, 'Undo').click();
  await expect(button(phone, 'Start Sheets')).toHaveCount(0);
});

test('opens a scanned code with a Done button', async () => {
  await phone.getByText('Change sheets').click();
  await button(phone, 'QR code').click();
  const link = /http\S+\/q\/([\w-]+)/.exec(await dialog(phone).innerText())!;
  await shot(phone, '19-label');
  await phone.emulateMedia({ media: 'print' });
  await expect(button(phone, 'Print')).toBeHidden();
  await expect(phone.getByRole('navigation', { includeHidden: true })).toBeHidden();
  await shot(phone, '19-label-print');
  await phone.emulateMedia({ media: null });
  await closeSheet(phone);
  await sync(phone);
  await phone.goto(`/q/${link[1]}`);
  await expect(phone).toHaveURL('/');
  await expect(dialog(phone).getByRole('heading', { name: 'Change sheets' })).toBeVisible();
  await dialog(phone).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(phone.getByText(/^Change sheets: done, \+\d+ XP$/)).toBeVisible();
  await phone.goto('/q/laundry');
  await expect(dialog(phone).getByRole('heading', { name: 'Laundry' })).toBeVisible();
  await phone.goto('/q/019b0000-0000-7000-8000-00000000dead');
  await expect(phone.getByText(/This code belongs to something that was removed/)).toBeVisible();
  await closeSheet(phone);
});

test('grows with use: level news, quests, flowers and own rewards', async () => {
  await expect(phone.getByRole('listitem').filter({ hasText: 'Add a plant' })).toBeVisible(); // a quest to get started
  await phone.evaluate(async () => {
    const week = 7 * 86_400_000;
    const start = Date.now() - 41 * week;
    const id = (n: number) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    const row = (n: number, o: object) => ({ op: 'upsert', table: 'trackable', data: {
      id: id(n), createdAt: start, updatedAt: start, deletedAt: null, module: 'cleaning', kind: 'chore', icon: '', roomId: null, scheduleType: 'interval',
      intervalDays: 7, dueWindowPct: 0.15, seasonal: null, effort: 'L', pausedUntil: null, archived: false, plantId: null, firstDueAt: null,
      activeMonths: null, dates: null, color: null, notes: '', laundryTypeId: null, ...o } });
    const done = Array.from({ length: 40 }, (_, i) => ({ op: 'event', data: {
      id: id(1000 + i), type: 'completed', subjectType: 'trackable', subjectId: id(500), occurredAt: start + i * week, recordedAt: start, source: 'import', payload: {} } }));
    const res = await fetch('/api/sync/push', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ops: [row(500, { title: 'Deep clean' }), row(501, { title: 'Clean the oven', effort: 'M' }), ...done] }) });
    if (!res.ok) throw new Error(await res.text());
  });
  await sync(phone);
  await expect(phone.getByRole('heading', { name: "Today's quests" })).toBeVisible();
  await phone.waitForTimeout(2500); // rewards are written down after a short wait
  await sync(phone);
  await phone.reload();
  await expect(phone.getByText(/^You reached level \d+\.$/)).toBeVisible();
  await expect(phone.getByText('Clockwork.')).toBeVisible();
  await phone.screenshot({ path: 'test-results/20-today-quests.png', fullPage: true });
  await button(phone, 'Nice').click();
  await expect(phone.getByText(/^You reached level/)).toHaveCount(0);

  await button(phone, 'Open the garden shed').click();
  await phone.waitForTimeout(300);
  await shot(phone, '21-shed');
  await button(phone, 'Plant a sunflower').click();
  await expect(button(phone, 'Your flowers: 1')).toBeVisible();
  await button(phone, 'Your flowers: 1').click();
  await button(phone, 'Add your own reward').click();
  await phone.getByLabel('Reward', { exact: true }).fill('Movie night');
  await dialog(phone).getByLabel('Acorns').fill('50');
  await button(phone, 'Add reward').click();
  const acorns = async () => Number(await dialog(phone).locator('dd').first().innerText());
  const before = await acorns();
  await button(phone, 'Get Movie night').click();
  await expect(phone.getByText('Enjoy: Movie night')).toBeVisible();
  await button(phone, 'Open the garden shed').click();
  await expect.poll(acorns).toBe(before - 50);
  await dialog(phone).getByRole('button', { name: 'Get Movie night' }).scrollIntoViewIfNeeded();
  await shot(phone, '22-rewards');
  await closeSheet(phone);
});

test('plans a quick clean that fits the time', async () => {
  await go(phone, 'home');
  await button(phone, 'Quick clean').click();
  await button(phone, '60 min').click();
  await expect(dialog(phone).getByText(/Clean the oven|Deep clean/).first()).toBeVisible();
  await button(phone, 'Start').click();
  await expect(phone.getByRole('timer')).toHaveText(/^(60:00|59:5\d)$/);
  for (const box of await dialog(phone).getByRole('checkbox').all()) await box.check();
  await shot(phone, '23-quick-clean');
  await button(phone, 'Finish').click();
  await expect(phone.getByText(/^Quick clean done, \+\d+ XP$/)).toBeVisible();
  await go(phone, 'today');
  await phone.screenshot({ path: 'test-results/24-today-after.png', fullPage: true });
});

test('makes a key that lets a Shortcut log things', async ({ request }) => {
  await go(phone, 'settings');
  await button(phone, 'Make a key').click();
  const key = await phone.locator('code', { hasText: /^tend_/ }).innerText();
  await button(phone, 'Copy key').scrollIntoViewIfNeeded();
  await shot(phone, '25-shortcuts');
  const call = (path: string, data: object) => request.post(`/api/shortcuts/${path}`, { data, headers: { authorization: `Bearer ${key}` } });
  expect(await (await call('shopping', { item: 'oat milk' })).json()).toEqual({ message: 'Oat milk is on the list' });
  expect((await (await call('done', { item: 'old chore' })).json()).message).toBe('Done: Old chore');
  await sync(phone);
  await go(phone, 'food');
  await phone.getByRole('button', { name: /shopping/i }).first().click();
  await expect(phone.getByText('Oat milk')).toBeVisible();
  await go(phone, 'settings');
  await button(phone, 'Remove key iPhone').click();
  await expect(button(phone, 'Remove key iPhone')).toHaveCount(0);
  expect((await call('done', { item: 'old chore' })).status()).toBe(401);
});
