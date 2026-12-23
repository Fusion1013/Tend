import { expect, test } from '@playwright/test';
import { PASSWORD, addChore, button, device, go, shot } from './helpers.ts';

const LONG = 'with a name that is far too long to fit on one line of a phone';

test('long lists and names never make a page wider than the phone', async ({ browser }) => {
  // Not isMobile: a page that is too wide would zoom out and hide its own width
  const phone = await device(browser);
  await phone.getByLabel('Setup code').fill('e2e-code');
  await phone.getByLabel('Password').fill(PASSWORD);
  await button(phone, 'Create account').click();
  await go(phone, 'plants');
  for (let i = 1; i <= 12; i++) {
    await button(phone, 'Add a plant').click();
    await phone.getByLabel('Name').fill(i === 1 ? `Plant ${LONG}` : `Windowsill plant ${i}`);
    await button(phone, 'Add plant').click();
    await expect(phone.getByRole('dialog')).toHaveCount(0);
  }
  await addChore(phone, `Chore ${LONG}`);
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
