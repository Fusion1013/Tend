import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { linkLines, matchIngredient, newIngredient, readLines } from '@tend/content';
import { activeEvents, isWatering, loadPhase, parseIngredient, startLoad, uuidv7 } from '@tend/core';
import { recipeSchema, type Ingredient, type Recipe } from '@tend/schema';
import { newToken, sha256 } from './auth.ts';
import type { Db } from './db.ts';
import { ImportError, type importRecipe } from './importer.ts';
import { advanceLoad } from './laundry.ts';
import { joinNames, loadItems, type Item } from './reminders.ts';
import { apiToken, event, ingredient, laundryLoad, laundryType, recipe, shoppingItem } from './schema.ts';
import { completeTrackable, insertEvent, saveRow } from './sync.ts';

export function createToken(db: Db, label: string) {
  const token = `tend_${newToken()}`;
  const id = uuidv7();
  db.insert(apiToken).values({ id, label, tokenHash: sha256(token), createdAt: Date.now() }).run();
  return { id, token };
}

const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The due plants, the due bins, or one thing by id or name. */
function find(items: Item[], text: string): { found: Item[]; what: string } | { error: string } {
  const byId = items.find((i) => i.t.id === text);
  if (byId) return { found: [byId], what: byId.title };
  const q = plain(text).replace(/^(?:the|all|my) /, '');
  if (/^(?:all )?(?:water |the )*(?:plants|plant)$/.test(q)) return { found: items.filter((i) => isWatering(i.t.kind) && i.s.isDue), what: 'plants' };
  if (/^(?:bins?|trash)$/.test(q)) return { found: items.filter((i) => i.t.kind === 'trash' && i.s.isDue), what: 'bins' };
  const names = (i: Item) => [plain(i.title), ...(i.plantName && isWatering(i.t.kind) ? [plain(i.plantName)] : [])];
  const exact = items.filter((i) => names(i).includes(q));
  const close = exact.length > 0 || !q ? exact : items.filter((i) => names(i).some((n) => n.includes(q)));
  if (close.length === 1) return { found: close, what: close[0]!.title };
  return { error: close.length === 0 ? `Nothing in Tend is called ${text}` : `Which one: ${joinNames(close.map((i) => i.title))}?` };
}

/** For iPhone Shortcuts, NFC tags and Siri. Every answer has a `message` that reads well aloud. */
export function createShortcuts(db: Db, load: typeof importRecipe) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    const row = token && db.select().from(apiToken).where(eq(apiToken.tokenHash, sha256(token))).get();
    if (!row) return c.json({ message: 'Tend does not accept this key', error: 'Unknown key' }, 401);
    db.update(apiToken).set({ lastUsedAt: Date.now() }).where(eq(apiToken.id, row.id)).run();
    await next();
  });
  const text = async (c: { req: { json: () => Promise<unknown> } }, key: string) =>
    z.object({ [key]: z.string().trim().min(1).max(2000) }).safeParse(await c.req.json().catch(() => null)).data?.[key];

  app.post('/done', async (c) => {
    const item = await text(c, 'item');
    if (!item) return c.json({ message: 'Say what you did' }, 400);
    const now = Date.now();
    if (/^(?:the )?laundry$/i.test(item)) return c.json({ message: nextLaundryStep(db, now) });
    const result = find(loadItems(db, now), item);
    if ('error' in result) return c.json({ message: result.error }, 404);
    if (result.found.length === 0) return c.json({ message: `No ${result.what} need you right now` });
    // A tag scanned twice shouldn't count twice
    const recent = new Set(activeEvents(db.select().from(event).all()).filter((e) => e.type === 'completed' && e.occurredAt > now - 10 * 60_000).map((e) => e.subjectId));
    const fresh = result.found.filter((i) => !recent.has(i.t.id));
    db.transaction((tx) => { for (const i of fresh) completeTrackable(tx, i.t.id, 'shortcut', now); }, { behavior: 'immediate' });
    return c.json({ message: fresh.length === 0 ? 'Already logged' : `Done: ${joinNames(fresh.map((i) => i.title))}` });
  });

  const ingredients = (): Ingredient[] => db.select().from(ingredient).where(isNull(ingredient.deletedAt)).all().map(({ seq: _, ...i }) => i);
  app.post('/shopping', async (c) => {
    const item = (await text(c, 'item'))?.slice(0, 100);
    if (!item) return c.json({ message: 'Say what to buy' }, 400);
    const now = Date.now();
    const { name, quantity, unit } = parseIngredient(item);
    const known = matchIngredient(name, ingredients()).match;
    const target = known ?? newIngredient(name, now);
    db.transaction((tx) => {
      if (!known) saveRow(tx, 'ingredient', target);
      const amounts = quantity === null ? [] : [{ quantity: Math.min(quantity, 1e6), unit, recipeId: null }];
      const row = tx.select().from(shoppingItem).where(and(eq(shoppingItem.ingredientId, target.id), isNull(shoppingItem.checkedAt), isNull(shoppingItem.deletedAt))).get();
      if (row) {
        const { seq: _, ...old } = row;
        saveRow(tx, 'shoppingItem', { ...old, amounts: [...old.amounts, ...amounts].slice(-50), updatedAt: Math.max(now, old.updatedAt + 1) });
      } else saveRow(tx, 'shoppingItem', { id: uuidv7(now), createdAt: now, updatedAt: now, deletedAt: null, ingredientId: target.id, amounts, checkedAt: null });
    }, { behavior: 'immediate' });
    return c.json({ message: `${target.name} is on the list` });
  });

  app.post('/recipe', async (c) => {
    const url = /https?:\/\/\S+/.exec(await text(c, 'url') ?? '')?.[0];
    if (!url || !z.url().safeParse(url).success) return c.json({ message: 'That is not a web address' }, 400);
    const have = db.select().from(recipe).where(and(eq(recipe.sourceUrl, url), isNull(recipe.deletedAt))).get();
    if (have) return c.json({ message: `You already have ${have.title}` });
    try {
      const d = await load(url);
      const now = Date.now();
      const all = ingredients();
      const linked = linkLines(readLines(d.ingredients.join('\n'), all), {}, [], all, now);
      const row: Recipe = recipeSchema.parse({
        id: uuidv7(now), createdAt: now, updatedAt: now, deletedAt: null, title: d.title, sourceUrl: url, servings: d.servings ?? 4, prepMin: d.prepMin,
        cookMin: d.cookMin, tags: d.tags, ingredients: linked.ingredients, steps: d.steps, notes: '', rating: null,
      });
      db.transaction((tx) => {
        for (const i of linked.touched) saveRow(tx, 'ingredient', i);
        saveRow(tx, 'recipe', row);
        insertEvent(tx, { id: uuidv7(now), type: 'created', subjectType: 'recipe', subjectId: row.id, occurredAt: now, recordedAt: now, source: 'shortcut', payload: { via: 'import' } });
      }, { behavior: 'immediate' });
      return c.json({ message: `Added ${row.title}` });
    } catch (e) {
      if (e instanceof ImportError) return c.json({ message: e.message }, 422);
      throw e;
    }
  });
  app.all('*', (c) => c.json({ message: 'Tend does not know this action' }, 404));
  return app;
}

/** One tag on the washer for the whole cycle: start, move, put away. The most urgent load goes first. */
function nextLaundryStep(db: Db, now: number): string {
  return db.transaction((tx) => {
    const loads = tx.select().from(laundryLoad).where(isNull(laundryLoad.deletedAt)).all().filter((l) => l.state !== 'done').sort((a, b) => a.createdAt - b.createdAt);
    const typeOf = (id: string) => tx.select().from(laundryType).where(eq(laundryType.id, id)).get();
    const at = (phase: string) => loads.find((l) => loadPhase(l, now) === phase);
    const wet = at('wet');
    if (wet) {
      advanceLoad(tx, wet.id, 'dry', 'shortcut', now);
      return `${typeOf(wet.typeId)?.name ?? 'Laundry'}: ${typeOf(wet.typeId)?.drying === 'rack' ? 'hung up' : 'in the dryer'}`;
    }
    const dry = at('dry');
    if (dry) {
      advanceLoad(tx, dry.id, 'put_away', 'shortcut', now);
      return `${typeOf(dry.typeId)?.name ?? 'Laundry'}: put away`;
    }
    const busy = at('washing');
    const waiting = at('waiting');
    if (busy) return `The washer needs ${Math.ceil((busy.washEndsAt! - now) / 60_000)} more minutes`;
    if (!waiting) return at('drying') ? 'Still drying' : 'The hamper is empty';
    const { seq: _, ...l } = waiting;
    const type = typeOf(l.typeId);
    const { patch, event: e } = startLoad(l, type?.washMin ?? 90, now);
    saveRow(tx, 'laundryLoad', { ...l, ...patch, updatedAt: Math.max(now, l.updatedAt + 1) });
    insertEvent(tx, { id: uuidv7(now), subjectType: 'laundry', subjectId: l.id, occurredAt: now, recordedAt: now, source: 'shortcut', ...e });
    return `${type?.name ?? 'Laundry'} started, ${type?.washMin ?? 90} minutes`;
  }, { behavior: 'immediate' });
}
