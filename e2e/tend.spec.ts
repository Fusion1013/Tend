import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, addChore, button, device, errors, go, isoIn, shot, signIn, sync } from './helpers.ts';

test.describe.configure({ mode: 'serial' });

let phone: Page;
let desktop: Page;

test.beforeAll(async ({ browser }) => { phone = await device(browser, { hasTouch: true, isMobile: true }); });
test.afterAll(() => { expect(errors).toEqual([]); });

test('sets up the account and a first room from a template', async () => {
  await phone.getByLabel('Setup code').fill('wrong');
  await phone.getByLabel('Password').fill(PASSWORD);
  await button(phone, 'Create account').click();
  await expect(phone.getByRole('alert')).toHaveText('Wrong setup code');
  await phone.getByLabel('Setup code').fill('e2e-code');
  await button(phone, 'Create account').click();
  await shot(phone, '01-empty');

  await button(phone, 'Add a room').click();
  await button(phone, /Bathroom/).click();
  await phone.getByLabel(/Wash bathmats/).uncheck();
  await shot(phone, '02-room');
  await button(phone, 'Add room').click();
  await expect(phone.getByRole('heading', { name: /Bathroom/ })).toBeVisible();
  await expect(phone.getByText('Clean toilet')).toBeVisible();
  await expect(phone.getByText('Wash bathmats')).toHaveCount(0);
  await go(phone, 'today');
  // Only one of the four is due on day one
  await expect(button(phone, /^Mark .* done$/)).toHaveCount(1);
});

test('completes with a tap, a swipe and undo', async () => {
  await button(phone, 'Mark Clean sink and mirror done').click();
  await expect(phone.getByText('Clean sink and mirror: done, +10 XP')).toBeVisible();
  await expect(phone.getByText('Nothing needs you right now.')).toBeVisible();
  await button(phone, 'Undo').click();
  await expect(button(phone, 'Mark Clean sink and mirror done')).toBeVisible();

  const row = (await phone.getByText('Clean sink and mirror').boundingBox())!;
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: row.y + 10 }] });
  const swipe = async (from: number, to: number) => {
    await touch('touchStart', from);
    for (let i = 1; i <= 6; i++) await touch('touchMove', from + ((to - from) * i) / 6);
    await touch('touchEnd');
  };
  await swipe(280, 120);
  await expect(phone.getByRole('dialog')).toBeVisible();
  await button(phone, 'Tomorrow').click();
  await expect(phone.getByText('Nothing needs you right now.')).toBeVisible();
  await button(phone, 'Undo').click();
  await expect(phone.getByText('Clean sink and mirror')).toBeVisible();
  await swipe(100, 260);
  await expect(phone.getByText('Clean sink and mirror: done, +10 XP')).toBeVisible();
});

test('logs an earlier day, skips and shows the history', async () => {
  await addChore(phone, 'Vacuum the car');
  await phone.getByText('Vacuum the car').click();
  await phone.getByLabel('Done on an earlier day').fill(isoIn(-3));
  await button(phone, 'Log it').click();
  await button(phone, /Coming up/).click();
  await expect(phone.getByText('Done 3 days ago, due in 4 days')).toBeVisible();
  await phone.getByText('Vacuum the car', { exact: true }).click();
  await button(phone, 'Done quickly').click();
  await phone.getByText('Vacuum the car', { exact: true }).click();
  await expect(phone.getByText(/today \(quickly\)/)).toBeVisible();
  await expect(phone.getByText(/3 days ago/)).toBeVisible();
  await shot(phone, '03-task');
  await button(phone, 'Edit chore').click();
  await phone.getByLabel('Every (days)').fill('30');
  await button(phone, 'Save').click();
  await go(phone, 'home');
  await expect(phone.getByText('Done today, due in 15 days')).toBeVisible(); // half of 30 after a quick clean
});

test('adds plants and waters them in one round', async () => {
  const add = async (kind: string, options: { name?: string; self?: boolean; ago?: string; room?: string }) => {
    await go(phone, 'plants');
    await button(phone, 'Add a plant').click();
    const species = await phone.locator('option', { hasText: kind }).getAttribute('value');
    await phone.getByLabel('Kind of plant').selectOption(species);
    if (options.name) await phone.getByLabel('Name').fill(options.name);
    if (options.self) await phone.getByLabel('Self-watering pot').check();
    if (options.ago) await phone.getByLabel(/Last (watered|refilled)/).selectOption({ label: options.ago });
    if (options.room) await phone.getByLabel('Room').selectOption({ label: options.room });
    if (options.name === 'Monty') await shot(phone, '04-plant');
    await button(phone, 'Add plant').click();
    await expect(phone.getByText(`${options.name ?? kind} added, +20 XP`)).toBeVisible();
  };
  await add('Monstera (', { name: 'Monty', room: 'Bathroom' });
  await add('Snake plant', { self: true });
  await add('Peace lily', { ago: 'Today' });
  await expect(button(phone, 'Start watering round (2)')).toBeVisible();
  await go(phone, 'today');
  await expect(phone.getByText('2 plants are thirsty')).toBeVisible();
  await expect(phone.getByRole('img', { name: 'Greenhouse: 3 plants, 2 thirsty' })).toBeVisible();
  await button(phone, 'Water').click();
  await expect(phone.getByRole('dialog').getByText('refill the reservoir')).toBeVisible();
  await phone.getByLabel(/Monty/).check();
  await shot(phone, '05-round');
  await button(phone, 'Mark the last one done').click();
  await expect(phone.getByText('Snake plant watered, +10 XP')).toBeVisible();
  await expect(phone.getByRole('img', { name: 'Greenhouse: 3 plants, 0 thirsty' })).toBeVisible();
  // Changing the pot keeps the history
  await go(phone, 'plants');
  await phone.getByText('Monty').click();
  await phone.getByLabel('Self-watering pot').check();
  await button(phone, 'Save').click();
  await expect(phone.getByText(/^Refilled today/)).toHaveCount(2);
});

test('plans bins and reminds the evening before', async () => {
  await go(phone, 'home');
  await button(phone, 'Add bins').click();
  for (const name of ['Residual', 'Paper']) {
    await phone.getByLabel('Add a bin').fill(name);
    await button(phone, 'Add').click();
    await expect(button(phone, `Remove ${name}`)).toBeVisible();
  }
  await phone.getByLabel('First pickup').fill(isoIn(1));
  await button(phone, 'Fill in dates').click();
  await expect(phone.getByRole('button', { name: /: Residual, Paper$/ }).first()).toBeVisible();
  await phone.getByRole('heading', { name: 'Pickup days' }).scrollIntoViewIfNeeded();
  await shot(phone, '06-bins');
  // A holiday shift for one bin only
  await phone.getByRole('group', { name: 'Bins to change' }).getByRole('button', { name: 'Residual' }).click();
  await button(phone, 'Next month').click();
  const shifted = phone.getByRole('button', { name: /: Residual, Paper$/ }).first();
  const label = (await shifted.getAttribute('aria-label'))!.split(':')[0]!;
  await shifted.click();
  await expect(phone.getByRole('button', { name: `${label}: Residual`, exact: true })).toBeVisible();
  await button(phone, 'Close').click();

  await go(phone, 'today');
  await expect(phone.getByRole('heading', { name: 'Tonight' })).toBeVisible();
  await expect(phone.getByText(/Put out (Paper and Residual|Residual and Paper)/)).toBeVisible();
  await phone.evaluate(() => window.scrollTo(0, 0));
  await phone.screenshot({ path: 'test-results/07-today.png', fullPage: true });
  await button(phone, 'Bins are out').click();
  await expect(phone.getByText('Bins are out, +15 XP')).toBeVisible();
  await expect(phone.getByRole('heading', { name: 'Tonight' })).toHaveCount(0);
});

const food = async (tab: string) => {
  await go(phone, 'food');
  await phone.getByRole('group', { name: 'Food', exact: true }).getByRole('button', { name: tab }).click();
};
const stock = (name: string) => phone.getByRole('group', { name: `Stock of ${name}`, exact: true });

test('imports a recipe and shops for what is missing', async () => {
  await phone.route('**/api/recipes/import', (route) => (route.request().postData()!.includes('broken')
    ? route.fulfill({ status: 422, json: { error: 'No recipe found on that page. You can copy it in by hand' } })
    : route.fulfill({ json: {
      title: 'Krämig pasta', sourceUrl: 'https://recept.example/pasta', servings: 4, prepMin: 10, cookMin: 20, tags: ['middag'],
      ingredients: ['400 g spaghetti', '3 dl grädde', '2 vitlöksklyftor', 'Till servering', '1 kruka färsk basilika (valfritt)', 'salt'],
      steps: ['Koka pastan i 10 minuter.', 'Blanda allt och låt sjuda i 2 sek.'],
    } })));
  await food('Pantry');
  for (const x of ['spaghetti', 'olja']) {
    await phone.getByLabel('Add something you have').fill(x);
    await button(phone, 'Add').click();
  }
  await expect(stock('Spaghetti').getByRole('button', { name: 'Plenty' })).toHaveAttribute('aria-pressed', 'true');

  await food('Recipes');
  await button(phone, 'Add a recipe').click();
  await phone.getByLabel('Link to a recipe').fill('recept.example/broken');
  await button(phone, 'Import').click();
  await expect(phone.getByText('No recipe found on that page')).toBeVisible();
  await phone.getByLabel('Link to a recipe').fill('https://recept.example/pasta');
  await button(phone, 'Import').click();
  await expect(phone.getByLabel('Title')).toHaveValue('Krämig pasta');
  await phone.getByText('How Tend reads these (5)').click();
  await shot(phone, '10-import');
  await button(phone, 'Add recipe').click();
  await expect(phone.getByText('Krämig pasta added, +10 XP')).toBeVisible();
  await expect(phone.getByText('Missing grädde, vitlöksklyftor')).toBeVisible();

  await button(phone, /Krämig pasta/).click();
  await button(phone, 'More servings').click();
  await button(phone, 'More servings').click();
  await expect(phone.getByText('600 g spaghetti')).toBeVisible();
  await expect(phone.getByText('4½ dl grädde')).toBeVisible();
  await shot(phone, '11-recipe');
  await button(phone, 'Add 2 missing to the shopping list').click();
  await expect(phone.getByText('on the list')).toHaveCount(2);
  await button(phone, 'Close').click();
});

test('merges the shopping list and stocks the pantry', async () => {
  await food('Shopping');
  for (const x of ['1 dl grädde', 'toilet paper', 'oops']) {
    await phone.getByLabel('Add to the shopping list').fill(x);
    await button(phone, 'Add').click();
  }
  await expect(phone.getByText('Grädde, 5½ dl')).toBeVisible();
  await button(phone, 'Edit Oops').click();
  await button(phone, 'Remove from the shopping list').click();
  await expect(button(phone, 'Edit Oops')).toHaveCount(0);
  await phone.getByRole('checkbox', { name: /Grädde/ }).click();
  await phone.getByRole('checkbox', { name: /Vitlöksklyftor/ }).click();
  await expect(phone.getByRole('heading', { name: 'In the basket' })).toBeVisible();
  await shot(phone, '12-shopping');
  await button(phone, 'Done shopping').click();
  await expect(phone.getByText(/Shopping done, \+\d+ XP/)).toBeVisible();
  await button(phone, 'Undo').click();
  await expect(phone.getByRole('checkbox', { name: /Grädde/ })).toBeChecked();
  await button(phone, 'Done shopping').click();
  await expect(phone.getByRole('checkbox')).toHaveCount(1); // toilet paper stays
  await food('Recipes');
  await expect(phone.getByText('You have everything')).toBeVisible();
  await go(phone, 'today');
  await expect(phone.getByText('Dinner idea: Krämig pasta')).toBeVisible();
  await expect(phone.getByText('1 thing to buy')).toBeVisible();
});

test('cooks step by step and updates the pantry', async () => {
  await phone.getByText('Dinner idea: Krämig pasta').click();
  await button(phone, 'Start cooking').click();
  await phone.getByLabel('400 g spaghetti').check();
  await button(phone, 'Start').click();
  await button(phone, 'Start 10 min timer').click();
  await expect(phone.getByRole('list', { name: 'Timers' })).toContainText(/9:5\d|10:00/);
  await shot(phone, '13-cook');
  await button(phone, 'Next').click();
  await button(phone, 'Start 2 s timer').click();
  await expect(phone.getByText('2 s is up')).toBeVisible();
  await button(phone, 'Remove timer 10 min').click();
  await button(phone, 'Finish').click();
  await button(phone, '5 of 5').click();
  await stock('Grädde').getByRole('button', { name: 'Used up' }).click();
  await stock('Spaghetti').getByRole('button', { name: 'Low' }).click();
  await shot(phone, '14-cooked');
  await button(phone, 'Save').click();
  await expect(phone.getByText(/Krämig pasta cooked, \+\d+ XP/)).toBeVisible();
  await expect(phone.getByText('Dinner idea')).toHaveCount(0); // cooked just now
});

test('keeps staples stocked, checks the pantry and merges doubles', async () => {
  await food('Pantry');
  await button(phone, 'Spaghetti').click();
  await phone.getByLabel(/Always keep at home/).check();
  await button(phone, 'Save').click();
  await stock('Spaghetti').getByRole('button', { name: 'Out' }).click();
  await expect(phone.getByText('Spaghetti: out, on the shopping list')).toBeVisible();
  await phone.evaluate(() => window.scrollTo(0, 0));
  await shot(phone, '15-pantry');
  await button(phone, 'Quick pantry check').click();
  for (let i = 0; i < 4; i++) {
    if (i === 1) await shot(phone, '16-sweep');
    await phone.getByRole('dialog').getByRole('button', { name: 'Plenty' }).click();
  }
  await expect(phone.getByText('Pantry checked, +8 XP')).toBeVisible();

  await phone.getByLabel('Add something you have').fill('gräddklick');
  await button(phone, 'Add').click();
  await button(phone, 'Gräddklick').click();
  await phone.getByLabel('The same as another ingredient?').selectOption({ label: 'Grädde' });
  await button(phone, 'Merge').click();
  await expect(button(phone, 'Gräddklick')).toHaveCount(0);
});

test('asks before linking a similar ingredient', async () => {
  await food('Recipes');
  await button(phone, 'Add a recipe').click();
  await phone.getByLabel('Title').fill('Grönt te');
  await phone.getByLabel('Ingredients, one per line').fill('Topping:\n1 dl vispad grädde\n2 dl vatten');
  await phone.getByText('Is "vispad grädde" the same as Grädde?').waitFor();
  await button(phone, 'Yes').click();
  await button(phone, 'Add recipe').click();
  await expect(phone.getByText('Grönt te added, +20 XP')).toBeVisible();
  await button(phone, /Grönt te/).click();
  await expect(phone.getByText('missing', { exact: true })).toHaveCount(0);
  await button(phone, 'Edit recipe').click();
  await expect(phone.getByLabel('Ingredients, one per line')).toHaveValue('Topping:\n1 dl vispad grädde\n2 dl vatten');
  await button(phone, 'Remove recipe').click();
  await expect(button(phone, /Grönt te/)).toHaveCount(0);
  await button(phone, 'Undo').click();
  await expect(button(phone, /Grönt te/)).toBeVisible();
});

test('a second device gets everything, and changes flow both ways', async ({ browser }) => {
  await sync(phone);
  desktop = await device(browser, { viewport: { width: 1200, height: 800 } });
  await desktop.getByLabel('Password').fill('not the password');
  await button(desktop, 'Sign in').click();
  await expect(desktop.getByRole('alert')).toHaveText('Wrong password');
  await signIn(desktop);
  await expect(desktop.getByRole('img', { name: 'Greenhouse: 3 plants, 0 thirsty' })).toBeVisible();
  await go(desktop, 'food');
  await expect(desktop.getByText('Krämig pasta')).toBeVisible();
  await go(desktop, 'today');
  const level = (p: Page) => p.getByRole('progressbar', { name: 'Progress to next level' }).getAttribute('aria-valuenow');
  expect(await level(desktop)).toBe(await level(phone));

  await addChore(desktop, 'Water the balcony');
  await sync(desktop);
  await sync(phone);
  await expect(phone.getByText('Water the balcony')).toBeVisible();
  await shot(desktop, '08-desktop');
});

test('works offline after a reload and catches up later', async () => {
  await phone.evaluate(async () => { await navigator.serviceWorker.ready; });
  await phone.reload(); // the service worker now controls the page
  await phone.context().setOffline(true);
  await phone.reload();
  await addChore(phone, 'Clean the kettle');
  await go(phone, 'settings');
  await expect(phone.getByText(/Offline.*\(1 waiting\)/)).toBeVisible();
  await phone.context().setOffline(false);
  await expect(phone.getByText('Up to date', { exact: true })).toBeVisible();
  await sync(desktop);
  await expect(desktop.getByText('Clean the kettle')).toBeVisible();
});

test('removing a room keeps its chores', async () => {
  await go(desktop, 'home');
  await desktop.getByRole('button', { name: /Bathroom/ }).click();
  await button(desktop, 'Edit').click();
  await button(desktop, 'Remove room').click();
  await expect(desktop.getByRole('button', { name: /Bathroom/ })).toHaveCount(0);
  await expect(desktop.getByText('Clean toilet')).toBeVisible();
  await sync(desktop);
});

test('saves reminder times', async () => {
  await go(desktop, 'settings');
  const time = desktop.getByLabel("What's due today: time");
  await time.fill('07:15');
  await desktop.getByRole('checkbox', { name: 'Bins, the evening before' }).uncheck();
  await desktop.reload();
  await go(desktop, 'settings');
  await expect(time).toHaveValue('07:15');
  await expect(desktop.getByRole('checkbox', { name: 'Bins, the evening before' })).not.toBeChecked();
});

test('signs in with a passkey', async () => {
  const cdp = await desktop.context().newCDPSession(desktop);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } });
  await button(desktop, 'Add a passkey').click();
  await expect(desktop.getByText('Passkey added')).toBeVisible();
  await button(desktop, 'Sign out').click();
  await button(desktop, 'Sign in with a passkey').click();
  await expect(desktop.getByText('Water the balcony')).toBeVisible();
});

test('upgrades a device that still has Phase 0 data', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/icon.svg');
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('tend', 10); // Dexie stores version 1 as 10
    open.onupgradeneeded = () => {
      const d = open.result;
      for (const [name, key] of [['room', 'id'], ['trackable', 'id'], ['event', 'id'], ['meta', 'key']]) d.createObjectStore(name!, { keyPath: key });
      d.transaction; open.transaction!.objectStore('event').createIndex('subjectId', 'subjectId');
      for (const name of ['outbox', 'rejected']) d.createObjectStore(name, { keyPath: 'n', autoIncrement: true });
      const data = {
        id: '019b0000-0000-7000-8000-000000000001', createdAt: 1, updatedAt: 1, deletedAt: null, module: 'cleaning', kind: 'chore',
        title: 'Old chore', icon: '', roomId: null, scheduleType: 'interval', intervalDays: 7, dueWindowPct: 0.15, seasonal: null,
        effort: 'S', pausedUntil: null, archived: false,
      };
      open.transaction!.objectStore('trackable').put(data);
      open.transaction!.objectStore('outbox').put({ op: { op: 'upsert', table: 'trackable', data } });
    };
    open.onsuccess = () => { open.result.close(); resolve(); };
    open.onerror = () => reject(open.error);
  }));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Mark Old chore done' })).toBeVisible();
  await sync(page);
  await sync(phone);
  await expect(phone.getByRole('button', { name: 'Mark Old chore done' })).toBeVisible();
});

test('looks right in the dark', async () => {
  await phone.emulateMedia({ colorScheme: 'dark' });
  await phone.evaluate(() => window.scrollTo(0, 0));
  await shot(phone, '09-dark');
});
