import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LaundryLoad, LaundryType } from '@tend/schema';
import { planLaundry } from '../src/laundry.ts';
import { completeTrackable, newLoad } from '../src/sync.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultReminders, type Ingredient, type Op, type Plant, type Recipe, type ShoppingItem, type Trackable } from '@tend/schema';
import { DAY, uuidv7 } from '@tend/core';
import { createApp } from '../src/app.ts';
import { backupIfNeeded, restore, toKeep } from '../src/backup.ts';
import type { Config } from '../src/config.ts';
import { getEpoch, openDb, type Db } from '../src/db.ts';
import { createAction, enqueue, runAction, runDueJobs, type Notification } from '../src/notify.ts';
import { planReminders, saveReminders } from '../src/reminders.ts';
import { event, job, pushSubscription } from '../src/schema.ts';
import { pull, push } from '../src/sync.ts';

const ORIGIN = 'https://tend.test';
const migrations = join(import.meta.dirname, '../migrations');
let dir: string;
let db: Db;
let config: Config;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tend-'));
  db = openDb(join(dir, 'data'), migrations);
  config = {
    port: 0, publicOrigin: ORIGIN, secureCookies: true, setupToken: 'code', dataDir: join(dir, 'data'),
    backupDir: join(dir, 'backups'), migrationsDir: migrations, webDir: null, ntfy: null,
  };
  app = createApp(db, config);
});
afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => app.request(path, {
  method: 'POST', body: JSON.stringify(body), headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
});
const signIn = async () => {
  const res = await post('/api/auth/setup', { token: 'code', password: 'correct horse' });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0]!;
};
const chore = (o: Partial<Trackable> = {}): Trackable => ({
  id: uuidv7(), createdAt: 1000, updatedAt: 1000, deletedAt: null, module: 'cleaning', kind: 'chore', title: 'Vacuum',
  icon: '', roomId: null, scheduleType: 'interval', intervalDays: 7, dueWindowPct: 0.15, seasonal: null, effort: 'M',
  pausedUntil: null, archived: false, plantId: null, firstDueAt: null, activeMonths: null, dates: null, color: null, notes: '', laundryTypeId: null, ...o,
});
const upsert = (data: Trackable): Op => ({ op: 'upsert', table: 'trackable', data });
const done = (subjectId: string): Op => ({ op: 'event', data: {
  id: uuidv7(), type: 'completed', subjectType: 'trackable', subjectId, occurredAt: 5, recordedAt: 5, source: 'app', payload: {},
} });

describe('auth', () => {
  it('needs the setup code, and works only once', async () => {
    expect((await post('/api/auth/setup', { token: 'nope', password: 'correct horse' })).status).toBe(403);
    expect((await post('/api/auth/setup', { token: 'code', password: 'short' })).status).toBe(400);
    await signIn();
    expect((await post('/api/auth/setup', { token: 'code', password: 'another password' })).status).toBe(409);
  });
  it('protects data and sets a safe cookie', async () => {
    expect((await app.request('/api/sync/pull')).status).toBe(401);
    expect((await post('/api/sync/push', { ops: [] })).status).toBe(401);
    const cookie = await signIn();
    expect((await app.request('/api/sync/pull', { headers: { cookie } })).status).toBe(200);
    const login = await post('/api/auth/login', { password: 'correct horse' });
    expect(login.headers.get('set-cookie')).toMatch(/HttpOnly.*Secure.*SameSite=Lax/);
  });
  it('ends the session on sign-out', async () => {
    const cookie = await signIn();
    await post('/api/auth/logout', {}, { cookie });
    expect((await app.request('/api/sync/pull', { headers: { cookie } })).status).toBe(401);
  });
  it('rejects other origins', async () => {
    const cookie = await signIn();
    expect((await post('/api/sync/push', { ops: [] }, { cookie, origin: 'https://evil.test' })).status).toBe(403);
  });
  it('limits guessing per client', async () => {
    await signIn();
    const from = { 'x-forwarded-for': '203.0.113.9' };
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await post('/api/auth/login', { password: `wrong ${i}` }, from)).status);
    expect(codes.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    expect((await post('/api/auth/login', { password: 'correct horse' }, { 'x-forwarded-for': '203.0.113.10' })).status).toBe(200);
  });
});

describe('sync', () => {
  it('returns what was pushed, unchanged, exactly once', () => {
    const t = chore({ seasonal: { months: [10, 11], multiplier: 1.5 } });
    const e = done(t.id);
    push(db, [upsert(t), e]);
    push(db, [upsert(t), e]); // a retry after a lost response
    const r = pull(db, 0);
    expect(r.changes.map((c) => c.data)).toEqual([t, e.data]);
    expect(pull(db, r.cursor).changes).toEqual([]);
  });
  it('keeps the newest edit whatever order they arrive in, and resends the winner', () => {
    const t = chore();
    push(db, [upsert({ ...t, title: 'Newer', updatedAt: 3000 })]);
    const { cursor } = pull(db, 0);
    push(db, [upsert({ ...t, title: 'Older', updatedAt: 2000 })]);
    expect(pull(db, cursor).changes.map((c) => 'title' in c.data && c.data.title)).toEqual(['Newer']);
  });
  it('does not let a fast clock win forever', () => {
    const t = chore();
    push(db, [upsert({ ...t, title: 'From the future', updatedAt: 99_999 })], 5000);
    push(db, [upsert({ ...t, title: 'Later', updatedAt: 6000 })], 6000);
    expect(pull(db, 0).changes[0]!.data).toMatchObject({ title: 'Later' });
  });
  it('rejects a bad op without losing the good ones', () => {
    const t = chore();
    const r = push(db, [{ op: 'upsert', table: 'trackable', data: { ...t, title: '' } }, { nonsense: 1 }, upsert(t)]);
    expect(r.rejected.map((x) => x.index)).toEqual([0, 1]);
    expect(pull(db, 0).changes).toHaveLength(1);
  });
  it('accepts rows from a Phase 0 client', () => {
    const { plantId, firstDueAt, activeMonths, dates, color, notes, ...old } = chore();
    expect(push(db, [{ op: 'upsert', table: 'trackable', data: old }]).rejected).toEqual([]);
    expect(pull(db, 0).changes[0]!.data).toMatchObject({ plantId: null, dates: null, notes: '' });
  });
  it('syncs recipes and shopping items unchanged', () => {
    const base = { createdAt: 1, updatedAt: 1, deletedAt: null };
    const recipe: Recipe = {
      id: uuidv7(), ...base, title: 'Dal', sourceUrl: 'https://x.se/dal', servings: 4, prepMin: null, cookMin: 30, tags: ['vegan'],
      ingredients: [{ raw: '3 dl lentils', ingredientId: uuidv7(), quantity: 3, unit: 'dl', note: '', optional: false }],
      steps: ['Boil'], notes: '', rating: 5,
    };
    const item: ShoppingItem = { id: uuidv7(), ...base, ingredientId: uuidv7(), amounts: [{ quantity: null, unit: '', recipeId: recipe.id }], checkedAt: null };
    expect(push(db, [{ op: 'upsert', table: 'recipe', data: recipe }, { op: 'upsert', table: 'shoppingItem', data: item }]).rejected).toEqual([]);
    expect(pull(db, 0).changes.map((c) => c.data)).toEqual([recipe, item]);
    const bad = { ...recipe, id: uuidv7(), sourceUrl: 'javascript:alert(1)' };
    expect(push(db, [{ op: 'upsert', table: 'recipe', data: bad }]).rejected).toHaveLength(1);
  });
  it('pages without gaps or repeats', () => {
    const ids = Array.from({ length: 25 }, () => chore());
    push(db, ids.flatMap((t) => [upsert(t), done(t.id)]));
    const seen: number[] = [];
    let cursor = 0;
    for (let more = true; more;) {
      const r = pull(db, cursor, 7);
      seen.push(...r.changes.map((c) => c.seq));
      ({ cursor, hasMore: more } = r);
    }
    expect(seen).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
});

describe('notifications', () => {
  it('logs a completion once, however often the button is pressed', async () => {
    const t = chore();
    push(db, [upsert(t)]);
    const { url } = createAction(db, config, 'done', [t.id]);
    const path = new URL(url).pathname;
    expect((await app.request(path)).status).not.toBe(200); // GET must not trigger it
    // No cookie and no Origin header, like the ntfy app
    expect((await app.request(path, { method: 'POST' })).status).toBe(200);
    expect((await app.request(path, { method: 'POST' })).status).toBe(200);
    const events = pull(db, 0).changes.filter((c) => c.table === 'event');
    expect(events).toHaveLength(1);
    expect(events[0]!.data).toMatchObject({ type: 'completed', source: 'notification', subjectId: t.id });
  });
  it('refuses expired and unknown buttons', () => {
    const { url } = createAction(db, config, 'snooze', [uuidv7()]);
    expect(runAction(db, url.split('/').at(-1)!, Date.now() + 3 * DAY)).toBe('invalid');
    expect(runAction(db, 'made-up')).toBe('invalid');
  });
  it('publishes to ntfy when due, and retries after a failure', async () => {
    const got: { auth?: string; body: any }[] = [];
    const ntfy = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => { body += d; }).on('end', () => {
        got.push({ auth: req.headers.authorization, body: JSON.parse(body) });
        res.statusCode = got.length === 1 ? 500 : 200;
        res.end('{}');
      });
    });
    await new Promise<void>((r) => ntfy.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(ntfy.address() as AddressInfo).port}`;
    const cfg = { ...config, ntfy: { url, publicUrl: url, topic: 'tp', token: 'tk' } };
    enqueue(db, { channel: 'ntfy', title: 'T', message: 'M', path: '/x', actions: [{ label: 'Done', url: 'https://a' }] }, 1000);
    expect(await runDueJobs(db, cfg, 999)).toBe(0);
    await runDueJobs(db, cfg, 1000);
    expect(db.select().from(job).get()).toMatchObject({ status: 'pending', attempts: 1 });
    await runDueJobs(db, cfg, 1000 + 60_000);
    expect(db.select().from(job).get()).toMatchObject({ status: 'done', attempts: 2, error: null });
    expect(got[1]).toMatchObject({ auth: 'Bearer tk', body: { topic: 'tp', click: `${ORIGIN}/x`, actions: [{ action: 'http', method: 'POST' }] } });
    ntfy.close();
  });
  it('encrypts and signs a browser push, failing only because nothing listens there', async () => {
    const ecdh = createECDH('prime256v1');
    db.insert(pushSubscription).values({
      endpoint: 'https://127.0.0.1:1/x', p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url'), createdAt: 1,
    }).run();
    enqueue(db, { channel: 'webpush', title: 'T', message: 'M', path: '/', actions: [] }, 0);
    await runDueJobs(db, config);
    expect(db.select().from(job).get()!.error).toMatch(/ECONNREFUSED/);
  });
});

describe('backup', () => {
  it('writes one snapshot a day and restores it with a new epoch', () => {
    const t = chore();
    push(db, [upsert(t)]);
    const file = backupIfNeeded(db, config.backupDir)!;
    expect(backupIfNeeded(db, config.backupDir)).toBeNull();
    push(db, [upsert(chore())]);
    const epoch = getEpoch(db);
    db.$client.close();

    restore(file, config.dataDir);
    db = openDb(config.dataDir, migrations);
    expect(pull(db, 0).changes.map((c) => c.data.id)).toEqual([t.id]);
    expect(getEpoch(db)).not.toBe(epoch);
    expect(readdirSync(config.dataDir).some((f) => f.includes('before-restore'))).toBe(true);
  });
  it('refuses a damaged backup and leaves the database alone', () => {
    const bad = join(dir, 'bad.db');
    writeFileSync(bad, 'not a database at all, just some text that is long enough to be read');
    expect(() => restore(bad, config.dataDir)).toThrow();
    expect(readdirSync(config.dataDir)).toContain('tend.db');
  });
  it('keeps 7 daily and 4 weekly snapshots', () => {
    const names = Array.from({ length: 90 }, (_, i) => `tend-${new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)}.db`);
    const keep = [...toKeep(names)].sort().reverse();
    expect(keep).toHaveLength(11);
    expect(keep.slice(0, 7)).toEqual(names.slice(-7).reverse());
  });
});

describe('reminders', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime();
  const cfg = () => ({ ...config, ntfy: { url: 'http://x', publicUrl: 'http://x', topic: 't', token: 'k' } });
  const sent = () => db.select().from(job).all().filter((j) => 'channel' in (j.payload as object)).map((j) => ({ id: j.id, ...(j.payload as Notification) }));
  const old = { createdAt: at(1, 12), updatedAt: at(1, 12) };
  const plantRow = (name: string): Plant => ({ id: uuidv7(), ...old, deletedAt: null, name, speciesId: null, roomId: null, potType: 'normal', notes: '' });
  const bin = (title: string, dates: string[]) => chore({ ...old, title, kind: 'trash', scheduleType: 'calendar', intervalDays: null, dates });

  it('sends one grouped digest a day, with working buttons', async () => {
    const [a, b] = [plantRow('Monty'), plantRow('Fern')];
    const water = [a, b].map((p) => chore({ ...old, module: 'plants', kind: 'watering', title: 'Water', plantId: p.id }));
    push(db, [
      { op: 'upsert', table: 'plant', data: a }, { op: 'upsert', table: 'plant', data: b },
      ...water.map(upsert), upsert(chore({ ...old, title: 'Vacuum' })), upsert(chore({ ...old, title: 'Not yet', firstDueAt: at(20, 0) })),
    ]);
    planReminders(db, cfg(), at(9, 7, 59));
    expect(sent()).toEqual([]);
    planReminders(db, cfg(), at(9, 8));
    planReminders(db, cfg(), at(9, 8, 1));
    expect(sent()).toHaveLength(1);
    const n = sent()[0]!;
    expect(n).toMatchObject({ title: '3 things today', message: 'Water: Monty and Fern\nVacuum' });
    expect(n.actions.map((x) => x.label)).toEqual(['All watered', 'Done: Vacuum']);

    // Monty was already watered in the app, so the button only logs Fern
    push(db, [{ op: 'event', data: { ...done(water[0]!.id).data, occurredAt: Date.now() } as never }]);
    expect((await app.request(new URL(n.actions[0]!.url).pathname, { method: 'POST' })).status).toBe(200);
    const log = db.select().from(event).all();
    expect(log.map((e) => [e.subjectId, e.source])).toEqual([[water[0]!.id, 'app'], [water[1]!.id, 'notification']]);
  });
  it('stays quiet when nothing is due, turned off, or long past', () => {
    planReminders(db, cfg(), at(9, 8));
    push(db, [upsert(chore(old))]);
    planReminders(db, cfg(), at(9, 9)); // today's digest was already decided
    planReminders(db, cfg(), at(10, 12)); // the server was off at 8
    saveReminders(db, { ...defaultReminders, digest: false });
    planReminders(db, cfg(), at(11, 8));
    expect(sent()).toEqual([]);
  });
  it('reminds of the bins the evening before, and again only if they are still in', () => {
    const [r1, r2] = [bin('Residual', ['2026-06-10', '2026-06-24', '2026-07-08']), bin('Paper', ['2026-06-10', '2026-06-24', '2026-07-08'])];
    push(db, [upsert(r1), upsert(r2)]);
    planReminders(db, cfg(), at(8, 19));
    expect(sent()).toEqual([]);
    planReminders(db, cfg(), at(9, 19));
    expect(sent()).toMatchObject([{ title: 'Put the bins out tonight', message: 'Residual and Paper', actions: [{ label: 'Done' }] }]);
    push(db, [{ op: 'event', data: { ...done(r1.id).data, occurredAt: at(9, 20) } as never }]);
    planReminders(db, cfg(), at(10, 6, 30));
    expect(sent().at(-1)).toMatchObject({ title: 'Bins are collected today', message: 'Paper' });
  });
  it('mentions food that is best before tomorrow', () => {
    const food = (name: string, bestBefore: string, stock: Ingredient['stock']): Op => ({ op: 'upsert', table: 'ingredient', data: {
      id: uuidv7(), ...old, deletedAt: null, name, aliases: [], category: 'dairy', location: 'fridge', stock, staple: false, bestBefore, restockedAt: null,
    } });
    push(db, [food('Feta', '2026-06-10', 'low'), food('Milk', '2026-06-10', 'out'), food('Ham', '2026-06-11', 'plenty')]);
    planReminders(db, cfg(), at(9, 8));
    expect(sent()).toMatchObject([{ title: 'Use it soon', message: 'Best before tomorrow: Feta', actions: [] }]);
  });
  it('warns weekly when pickup dates run out', () => {
    push(db, [upsert(bin('Paper', ['2026-06-30']))]);
    for (const d of [7, 8, 9, 10]) planReminders(db, cfg(), at(d, 8)); // 8 June 2026 is a Monday
    expect(sent().map((n) => n.title)).toEqual(['Add more pickup dates']);
  });
});

const laundry = (o: Partial<LaundryType> = {}): LaundryType => ({
  id: uuidv7(), createdAt: 1000, updatedAt: 1000, deletedAt: null, name: 'Towels', washMin: 60, drying: 'rack', dryMin: 24 * 60, ...o,
});
const typeOp = (data: LaundryType): Op => ({ op: 'upsert', table: 'laundryType', data });
const loadOp = (data: LaundryLoad): Op => ({ op: 'upsert', table: 'laundryLoad', data });
const loadsNow = () => pull(db, 0).changes.flatMap((c) => (c.table === 'laundryLoad' ? [c.data as LaundryLoad] : []));

describe('laundry timers', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime();
  const cfg = () => ({ ...config, ntfy: { url: 'http://x', publicUrl: 'http://x', topic: 't', token: 'k' } });
  const sent = () => db.select().from(job).all().flatMap((j) => ('channel' in (j.payload as object) ? [j.payload as Notification] : []));
  const washing = (type: LaundryType, end: number): LaundryLoad => ({ ...newLoad(type.id, 1000), state: 'washing', startedAt: end - 60 * 60_000, washEndsAt: end });

  it('says when the wash is done, nudges once, and moves the load on from the button', async () => {
    const type = laundry();
    const load = washing(type, at(9, 12));
    push(db, [typeOp(type), loadOp(load)]);
    planLaundry(db, cfg(), at(9, 11, 59));
    expect(sent()).toEqual([]);
    for (const m of [0, 1, 44, 45, 46, 120]) planLaundry(db, cfg(), at(9, 12, m));
    expect(sent().map((n) => n.title)).toEqual(['Washed: Towels', 'Still in the washer: Towels']);
    expect(sent()[0]!.actions.map((a) => a.label)).toEqual(['Hung up']);

    for (const n of sent()) expect((await app.request(new URL(n.actions[0]!.url).pathname, { method: 'POST' })).status).toBe(200);
    expect(loadsNow()).toMatchObject([{ id: load.id, state: 'drying' }]);
    expect(db.select().from(event).all().map((e) => e.type)).toEqual(['load_moved']); // the second button changed nothing
  });
  it('lets a rack wait for the morning and asks to put away the next evening', () => {
    const type = laundry();
    push(db, [typeOp(type), loadOp({ ...washing(type, at(8, 23)), state: 'drying', dryStartedAt: at(8, 23), dryEndsAt: at(9, 23) })]);
    planLaundry(db, cfg(), at(9, 23, 1));
    expect(sent()).toEqual([]);
    for (const h of [7, 12, 18, 20]) planLaundry(db, cfg(), at(10, h));
    planLaundry(db, cfg(), at(11, 19));
    expect(sent().map((n) => n.title)).toEqual(['Dry: Towels', 'Waiting to be put away: Towels']);
  });
  it('stays quiet for finished, removed and long-forgotten loads', () => {
    const type = laundry();
    push(db, [typeOp(type), loadOp({ ...washing(type, at(9, 12)), state: 'done', doneAt: at(9, 12) }), loadOp({ ...washing(type, at(9, 12)), deletedAt: 1 }), loadOp(washing(type, at(1, 12)))]);
    planLaundry(db, cfg(), at(9, 13));
    expect(sent()).toEqual([]);
  });
  it('puts sheets in the hamper once when a button says the bed is changed', () => {
    const type = laundry({ name: 'Sheets' });
    const t = chore({ laundryTypeId: type.id });
    push(db, [typeOp(type), upsert(t)]);
    runAction(db, createAction(db, config, 'done', [t.id]).url.split('/').at(-1)!);
    completeTrackable(db, t.id, 'notification', Date.now());
    expect(loadsNow()).toMatchObject([{ typeId: type.id, state: 'waiting' }]);
  });
});

describe('Shortcuts', () => {
  const draft = { title: 'Pancakes', servings: 4, prepMin: 5, cookMin: 20, tags: [], ingredients: ['3 dl flour', '2 eggs'], steps: ['Mix.', 'Fry.'], sourceUrl: 'https://food.example/p' };
  const withKey = async () => {
    app = createApp(db, config, async () => draft);
    const cookie = await signIn();
    const { token, id } = await (await post('/api/keys', { label: 'iPhone' }, { cookie })).json() as { token: string; id: string };
    // Shortcuts sends no origin and no cookie
    const call = (path: string, body: unknown, key = token) => app.request(`/api/shortcuts${path}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    });
    const say = async (path: string, body: unknown) => ((await (await call(path, body)).json()) as { message: string }).message;
    return { cookie, token, id, call, say };
  };

  it('accepts only a live key, which can do nothing else', async () => {
    const { cookie, token, id, call } = await withKey();
    expect((await call('/done', { item: 'x' }, 'tend_wrong')).status).toBe(401);
    expect((await app.request('/api/shortcuts/done', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/api/sync/pull?since=0', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    const list = await (await app.request('/api/keys', { headers: { cookie } })).text();
    expect(list).toContain('iPhone');
    expect(list).not.toContain(token);
    expect(db.$client.prepare('select token_hash from api_token').get()).not.toMatchObject({ token_hash: token });
    await post(`/api/keys/${id}/remove`, {}, { cookie });
    expect((await call('/done', { item: 'x' })).status).toBe(401);
    expect((await post('/api/keys', { label: 'x' })).status).toBe(401); // needs a sign-in
  });
  it('logs by name or id, once, and asks when it is unclear', async () => {
    const { say } = await withKey();
    const [vacuum, a, b] = [chore(), chore({ title: 'Clean oven' }), chore({ title: 'Clean sink' })];
    push(db, [vacuum, a, b].map(upsert));
    expect(await say('/done', { item: 'vacuum' })).toBe('Done: Vacuum');
    expect(await say('/done', { item: vacuum.id })).toBe('Already logged');
    expect(await say('/done', { item: 'clean' })).toBe('Which one: Clean oven and Clean sink?');
    expect(await say('/done', { item: 'fly a kite' })).toBe('Nothing in Tend is called fly a kite');
    expect(await say('/done', { item: 'bins' })).toBe('No bins need you right now');
    expect(db.select().from(event).all().map((e) => [e.subjectId, e.source])).toEqual([[vacuum.id, 'shortcut']]);
  });
  it('walks a load through the machine with one tag', async () => {
    const { say } = await withKey();
    expect(await say('/done', { item: 'laundry' })).toBe('The hamper is empty');
    const type = laundry();
    push(db, [typeOp(type), loadOp(newLoad(type.id, 1000))]);
    expect(await say('/done', { item: 'laundry' })).toBe('Towels started, 60 minutes');
    expect(await say('/done', { item: 'Laundry' })).toBe('The washer needs 60 more minutes');
    const [l] = loadsNow();
    push(db, [loadOp({ ...l!, washEndsAt: 1, updatedAt: l!.updatedAt + 1 })]);
    expect(await say('/done', { item: 'laundry' })).toBe('Towels: hung up');
    const [d] = loadsNow();
    push(db, [loadOp({ ...d!, dryEndsAt: 2, updatedAt: d!.updatedAt + 1 })]);
    expect(await say('/done', { item: 'laundry' })).toBe('Towels: put away');
    expect(loadsNow()).toMatchObject([{ state: 'done' }]);
  });
  it('adds shopping and shared recipes, linked to the same ingredients', async () => {
    const { say } = await withKey();
    expect(await say('/shopping', { item: '2 eggs' })).toMatch(/is on the list$/);
    expect(await say('/shopping', { item: 'eggs' })).toMatch(/is on the list$/);
    expect(await say('/recipe', { url: 'not a page' })).toBe('That is not a web address');
    expect(await say('/recipe', { url: 'https://food.example/p' })).toBe('Added Pancakes');
    expect(await say('/recipe', { url: 'https://food.example/p' })).toBe('You already have Pancakes');
    const { changes } = pull(db, 0);
    const of = (t: string) => changes.filter((c) => c.table === t).map((c) => c.data as never as Record<string, any>);
    expect(of('shoppingItem')).toHaveLength(1);
    expect(of('ingredient')).toHaveLength(2);
    expect(of('recipe')[0]!.ingredients.map((i: { ingredientId: string }) => i.ingredientId)).toContain(of('shoppingItem')[0]!.ingredientId);
  });
});

describe('cooking timers', () => {
  it('rings a little after the end, unless the app cancels it', async () => {
    config.ntfy = { url: 'http://x', publicUrl: 'http://x', topic: 't', token: 'k' };
    const cookie = await signIn();
    const ids = [uuidv7(), uuidv7()];
    const endsAt = Date.now() + 60_000;
    for (const id of ids) expect((await post('/api/timers', { id, title: 'Pasta', message: '10 min is up', endsAt }, { cookie })).status).toBe(200);
    await post(`/api/timers/${ids[0]}/cancel`, {}, { cookie });
    expect(db.select().from(job).all()).toMatchObject([{ id: `timer:${ids[1]}:ntfy`, runAt: endsAt + 4000, status: 'pending' }]);
  });
});
