import { expect, type Browser, type Page } from '@playwright/test';

export const PASSWORD = 'e2e password 123';
export const errors: string[] = [];

export async function device(browser: Browser, options = {}): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy|same key|act\(/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  return page;
}
export const go = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name }).click();
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export async function sync(page: Page) {
  await go(page, 'settings');
  await button(page, 'Sync now').click();
  await expect(page.getByText('Up to date', { exact: true })).toBeVisible();
  await go(page, 'today');
}
export async function signIn(page: Page) {
  await page.getByLabel('Password').fill(PASSWORD);
  await button(page, 'Sign in').click();
  await expect(page.getByRole('navigation')).toBeVisible();
}
export async function addChore(page: Page, name: string) {
  await go(page, 'home');
  await button(page, 'Add a chore').click();
  await page.getByLabel('Name').fill(name);
  await button(page, 'Add chore').click();
  await expect(page.getByText(name)).toBeVisible();
  await go(page, 'today');
}
export const isoIn = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/${name}.png` });
