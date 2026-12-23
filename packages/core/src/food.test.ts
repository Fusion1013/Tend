import { describe, expect, it } from 'vitest';
import type { Ingredient, TendEvent } from '@tend/schema';
import { amountText, coverage, formatQuantity, ingredientKey, parseIngredient, score, stepTimers } from './index.ts';

describe('ingredient lines', () => {
  it.each([
    ['200g spaghetti', 200, 'g', 'spaghetti', ''],
    ['2 cloves garlic, minced', 2, 'clove', 'garlic', 'minced'],
    ['3 dl grädde', 3, 'dl', 'grädde', ''],
    ['1 1/2 cups of flour', 1.5, 'cup', 'flour', ''],
    ['1½ msk olivolja', 1.5, 'tbsp', 'olivolja', ''],
    ['½ tsk salt', 0.5, 'tsp', 'salt', ''],
    ['2,5 dl mjölk', 2.5, 'dl', 'mjölk', ''],
    ['1,000 g flour', 1000, 'g', 'flour', ''],
    ['2–3 morötter', 3, '', 'morötter', ''],
    ['ca 400 g nötfärs', 400, 'g', 'nötfärs', ''],
    ['1 (400 g) can chickpeas', 1, 'can', 'chickpeas', '400 g'],
    ['1 burk krossade tomater (400 g)', 1, 'can', 'krossade tomater', '400 g'],
    ['2 x 400g cans chopped tomatoes', 800, 'g', 'chopped tomatoes', ''],
    ['4 st ägg', 4, '', 'ägg', ''],
    ['1 can', 1, '', 'can', ''],
    ['3 lemons', 3, '', 'lemons', ''],
    ['salt', null, '', 'salt', ''],
    ['Salt to taste', null, '', 'Salt', 'to taste'],
    ['smör till stekning', null, '', 'smör', 'till stekning'],
    ['1 cup passata (aka puree) ((Note 4))', 1, 'cup', 'passata', 'aka puree, Note 4'],
    ['2 tbsp (30 g) ghee, ( OR 1 tbsp oil (Note 3))', 2, 'tbsp', 'ghee', '30 g, OR 1 tbsp oil Note 3'],
    ['1/2 cup yoghurt (, full fat)', 0.5, 'cup', 'yoghurt', 'full fat'],
    ['1.5 lb / 750 g chicken thighs, cut', 750, 'g', 'chicken thighs', 'cut'],
    ['4 röda, färska chilifrukter', 4, '', 'röda färska chilifrukter', ''],
    ['Coriander/cilantro', null, '', 'Coriander', 'cilantro'],
    ['2 1/2 cm färsk ingefära', 2.5, 'cm', 'färsk ingefära', ''],
    ['1 msk smör eller olja', 1, 'tbsp', 'smör', 'eller olja'],
  ])('%s', (raw, quantity, unit, name, note) => {
    expect(parseIngredient(raw)).toEqual({ quantity, unit, name, note, optional: false });
  });
  it('spots optional ones', () => {
    expect(parseIngredient('1 chili (optional)')).toMatchObject({ name: 'chili', optional: true });
    expect(parseIngredient('ev. lite dill')).toMatchObject({ optional: true });
  });
  it('gives different spellings the same key', () => {
    expect(ingredientKey('Large Tomatoes')).toBe(ingredientKey('tomato'));
    expect(ingredientKey('finely chopped Onion')).toBe('onion');
    expect(ingredientKey('färsk basilika')).toBe('basilika');
    expect(ingredientKey('berries')).toBe('berry');
    expect(ingredientKey('fresh')).toBe('fresh');
  });
});

describe('amounts', () => {
  const a = (quantity: number | null, unit = '') => ({ quantity, unit });
  it('adds what can be added', () => {
    expect(amountText([a(2), a(1)])).toBe('3');
    expect(amountText([a(2, 'dl'), a(1, 'dl')])).toBe('3 dl');
    expect(amountText([a(500, 'g'), a(0.75, 'kg')])).toBe('1¼ kg');
    expect(amountText([a(1, 'dl'), a(2, 'tbsp')])).toBe('1.3 dl');
    expect(amountText([a(200, 'g'), a(1, 'can'), a(1, 'can')])).toBe('200 g + 2 cans');
    expect(amountText([a(null)])).toBe('');
  });
  it('writes kitchen numbers', () => {
    expect([0.5, 1.5, 1 / 3, 2.999, 0.1, 12.4, 333].map(formatQuantity)).toEqual(['½', '1½', '⅓', '3', '0.1', '12', '335']);
  });
});

it('finds timers in English and Swedish steps', () => {
  const seconds = (s: string) => stepTimers(s).map((t) => t.seconds);
  expect(seconds('Simmer for 20-25 minutes, then rest 1 hour.')).toEqual([1200, 3600]);
  expect(seconds('Koka i 10 minuter. Vila ca 1,5 timme, stek 30 sek.')).toEqual([600, 5400, 30]);
  expect(seconds('Cut into 3 pieces and heat to 200 °C with 2 hams')).toEqual([]);
});

it('compares a recipe with what is at home', () => {
  const ing = (id: string, stock: Ingredient['stock'], staple = false) => [id, { id, stock, staple }] as [string, Ingredient];
  const home = new Map([ing('pasta', 'plenty'), ing('feta', 'out'), ing('salt', null, true), ing('dill', null), ing('milk', 'low')]);
  const line = (ingredientId: string | null, optional = false) => ({ raw: '', ingredientId, quantity: null, unit: '', note: '', optional });
  const c = coverage({ ingredients: [line(null), line('pasta'), line('pasta'), line('feta'), line('salt'), line('dill', true), line('milk')] }, home);
  expect(c).toMatchObject({ needed: 4, share: 0.75, missing: [{ id: 'feta' }] });
});

describe('cooking XP', () => {
  const T = new Date(2026, 5, 1, 12).getTime();
  let n = 0;
  const ev = (type: TendEvent['type'], subjectType: TendEvent['subjectType'], subjectId: string, hours: number, payload = {}): TendEvent =>
    ({ id: `e${n++}`, type, subjectType, subjectId, occurredAt: T + hours * 3_600_000, recordedAt: T, source: 'app', payload });
  const xp = (e: TendEvent[]) => score(e, []).map((l) => l.xp);
  it('pays for cooking once per meal, with a first-time bonus', () => {
    expect(xp([ev('cooked', 'recipe', 'r', 0, { rating: 4 }), ev('cooked', 'recipe', 'r', 1), ev('cooked', 'recipe', 'r', 24)])).toEqual([42, 0, 30]);
  });
  it('limits trips, recipes and sweeps per day', () => {
    expect(xp([0, 1, 2].map((h) => ev('shopped', 'shopping', `s${h}`, h)))).toEqual([20, 20, 0]);
    expect(xp([ev('created', 'recipe', 'a', 0, { via: 'import' }), ev('created', 'recipe', 'b', 0, { via: 'manual' })])).toEqual([10, 20]);
    expect(xp([ev('swept', 'pantry', 'p', 0, { count: 10 }), ev('swept', 'pantry', 'p', 1, { count: 10 }), ev('swept', 'pantry', 'p', 2, { count: 3 })])).toEqual([20, 10, 0]);
  });
});
