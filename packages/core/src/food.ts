import type { Amount, Ingredient, Recipe, StockLevel } from '@tend/schema';

type Dimension = 'mass' | 'volume';
/** Canonical unit -> how much of the base unit (g or ml) it is. Others can only be added to themselves. */
const SIZES: Record<string, [Dimension, number]> = {
  mg: ['mass', 0.001], g: ['mass', 1], hg: ['mass', 100], kg: ['mass', 1000], oz: ['mass', 28.35], lb: ['mass', 453.6],
  ml: ['volume', 1], krm: ['volume', 1], cl: ['volume', 10], dl: ['volume', 100], l: ['volume', 1000],
  tsp: ['volume', 5], tbsp: ['volume', 15], cup: ['volume', 240],
};
const WORDS: Record<string, string> = {
  mg: 'mg', g: 'g', gr: 'g', gram: 'g', grams: 'g', hg: 'hg', hekto: 'hg', kg: 'kg', kilo: 'kg', oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', ml: 'ml', cl: 'cl', dl: 'dl', deciliter: 'dl', l: 'l', liter: 'l', liters: 'l',
  litre: 'l', litres: 'l', krm: 'krm', kryddmått: 'krm', tsk: 'tsp', tesked: 'tsp', teskedar: 'tsp', tsp: 'tsp', teaspoon: 'tsp',
  teaspoons: 'tsp', msk: 'tbsp', matsked: 'tbsp', matskedar: 'tbsp', tbsp: 'tbsp', tbs: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup', st: '', stycken: '', styck: '', pcs: '', piece: '', pieces: '', bit: '', bitar: '',
  clove: 'clove', cloves: 'clove', klyfta: 'clove', klyftor: 'clove', can: 'can', cans: 'can', tin: 'can', tins: 'can', burk: 'can',
  burkar: 'can', pack: 'pack', packs: 'pack', package: 'pack', packages: 'pack', packet: 'pack', packets: 'pack', paket: 'pack',
  pkt: 'pack', förp: 'pack', förpackning: 'pack', förpackningar: 'pack', påse: 'bag', påsar: 'bag', bag: 'bag', bags: 'bag',
  jar: 'jar', jars: 'jar', bunch: 'bunch', bunches: 'bunch', knippe: 'bunch', knippen: 'bunch', knippa: 'bunch', pinch: 'pinch',
  pinches: 'pinch', nypa: 'pinch', nypor: 'pinch', slice: 'slice', slices: 'slice', skiva: 'slice', skivor: 'slice',
  handful: 'handful', handfuls: 'handful', näve: 'handful', nävar: 'handful', kruka: 'pot', krukor: 'pot', stick: 'stick',
  sticks: 'stick', sprig: 'sprig', sprigs: 'sprig', kvist: 'sprig', kvistar: 'sprig', stalk: 'stalk', stalks: 'stalk', stjälk: 'stalk', stjälkar: 'stalk', cm: 'cm', tub: 'tub', tubs: 'tub', tube: 'tube',
};
const CONTAINERS = new Set(['can', 'pack', 'bag', 'jar', 'tub', 'tube']);
const VULGAR: Record<string, number> = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };

/** Reads a number at the start of `s`: 2, 1.5, 1,5, 1 1/2, 1½, ½ */
function readNumber(s: string): [value: number, rest: string] | null {
  let m = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*([1-9]\d*)/.exec(s);
  if (m) return [Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]), s.slice(m[0].length)];
  m = /^(\d+)?\s*([½¼¾⅓⅔⅛⅜⅝⅞])/.exec(s);
  if (m) return [Number(m[1] ?? 0) + VULGAR[m[2]!]!, s.slice(m[0].length)];
  m = /^[1-9]\d{0,2}(?:,\d{3})+(?!\d)/.exec(s);
  if (m) return [Number(m[0].replaceAll(',', '')), s.slice(m[0].length)];
  m = /^\d+(?:[.,]\d+)?/.exec(s);
  return m ? [Number(m[0].replace(',', '.')), s.slice(m[0].length)] : null;
}
function readUnit(s: string): [unit: string, rest: string] | null {
  const m = /^\s*(\p{L}+)\.?(?=[\s,(]|$)/u.exec(s);
  const unit = m && WORDS[m[1]!.toLowerCase()];
  return m && unit !== null && unit !== undefined ? [unit, s.slice(m[0].length)] : null;
}

export type ParsedIngredient = { quantity: number | null; unit: string; name: string; note: string; optional: boolean };

/** "2 cloves garlic, minced" or "3 dl grädde" -> quantity, unit, name and note. For ranges, the higher number. */
export function parseIngredient(raw: string): ParsedIngredient {
  const notes: string[] = [];
  let s = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
    .replace(/^[-–•*▢☐]\s*/, '').replace(/^(?:ca\.?|c:a|cirka|about|approx\.?|approximately|ungefär)\s+(?=[\d½¼¾⅓⅔⅛])/i, '');
  for (let before = ''; before !== s;) {
    before = s;
    s = s.replace(/\(\s*\(([^()]*)\)\s*\)/g, '($1)').replace(/(\([^()]*)\(([^()]*)\)/g, '$1$2'); // nested parentheses
  }
  let quantity: number | null = null;
  let unit = '';

  const first = readNumber(s);
  if (first) {
    [quantity, s] = first;
    const range = /^\s*(?:[-–—]|to\b|till\b)\s*/i.exec(s);
    const times = /^\s*[x×]\s*(?=\d)/i.exec(s);
    const next = range ? readNumber(s.slice(range[0].length)) : times ? readNumber(s.slice(times[0].length)) : null;
    if (next) {
      quantity = times ? quantity * next[0] : Math.max(quantity, next[0]);
      s = next[1];
    }
    const paren = /^\s*\(([^)]*)\)/.exec(s);
    if (paren) {
      notes.push(paren[1]!);
      s = s.slice(paren[0].length);
    }
    const u = readUnit(s);
    if (u && u[1].trim()) {
      [unit, s] = u;
      // "1.5 lb / 750 g": keep the metric one
      const other = /^\s*\/\s*/.exec(s);
      const metric = other && readNumber(s.slice(other[0].length));
      const metricUnit = metric && readUnit(metric[1]);
      if (metric && metricUnit && SIZES[metricUnit[0]]) [quantity, unit, s] = [metric[0], metricUnit[0], metricUnit[1]];
      const container = readUnit(s); // "400 g can tomatoes"
      if (container && container[1].trim() && CONTAINERS.has(container[0])) s = container[1];
    }
  }
  s = s.replace(/^\s*(?:of|av)\s+/i, '');
  s = s.replace(/\(([^)]*)\)/g, (_, n: string) => { notes.push(n); return ' '; });
  // "röda, färska chilifrukter": the comma sits between adjectives
  const comma = s.indexOf(', ');
  if (comma > 0 && s.slice(0, comma).trim().toLowerCase().split(' ').every((w) => DESCRIPTORS.has(w) || COLORS.has(w))) s = s.replace(',', '');
  const tail = /(?<=^\s*\p{L}+)\/(?=\p{L}+\s*$)|,\s|\s[-–]\s|\s(?:or|eller)\s|\s(?=(?:to taste|to serve|for (?:frying|serving|garnish|greasing|the pan)|till (?:stekning|servering|garnering|formen|pensling)|att servera|efter smak)\b)/iu.exec(s);
  if (tail && tail.index > 0) {
    notes.push(s.slice(tail.index).replace(/^[,\s/–-]+/, ''));
    s = s.slice(0, tail.index);
  }
  const optional = /\b(?:optional|valfritt|valfri|eventuellt)\b|^ev\.?\s/i;
  const isOptional = optional.test(raw.trim());
  const name = s.replace(/^\s*(?:ev\.?|eventuellt|optional:?)\s+/i, '').replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim();
  return { quantity, unit, name: name || raw.trim(), note: notes.map((n) => n.replace(/^[\s,;]+/, '').trim()).filter(Boolean).join(', '), optional: isOptional };
}

const DESCRIPTORS = new Set(('fresh freshly large small medium big ripe organic chopped finely roughly coarsely thinly diced sliced minced '
  + 'grated crushed peeled cooked softened melted färsk färska färskt stor stora stort liten litet små mellanstor hackad hackade hackat '
  + 'finhackad finhackade finhackat grovhackad riven rivna rivet finriven skivad skivade pressad pressade skalad skalade smält '
  + 'rumsvarmt rumstempererat ekologisk ekologiska ekologiskt').split(' '));

const COLORS = new Set('röd röda rött gul gula gult grön gröna grönt vit vita vitt red yellow green white'.split(' '));

/** What two spellings of the same ingredient have in common: "Large Tomatoes" and "tomato". */
export function ingredientKey(name: string): string {
  const words = name.normalize('NFC').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}%]+/gu, ' ').trim().split(' ');
  const kept = words.filter((w) => !DESCRIPTORS.has(w));
  return (kept.length > 0 ? kept : words).map((w) =>
    w.length <= 3 || /(?:ss|us|is)$/.test(w) ? w
      : w.endsWith('ies') ? `${w.slice(0, -3)}y`
        : w.endsWith('oes') ? w.slice(0, -2)
          : w.endsWith('s') ? w.slice(0, -1) : w).join(' ');
}

const round = (n: number, step: number) => Math.round(n / step) * step;
/** Kitchen numbers: 1½ rather than 1.5, and no false precision for large amounts. */
export function formatQuantity(q: number): string {
  if (q >= 100) return String(round(q, 5));
  if (q >= 10) return String(Math.round(q));
  const whole = Math.floor(q + 0.02);
  const rest = q - whole;
  if (Math.abs(rest) <= 0.02 && whole > 0) return String(whole);
  for (const [sign, value] of Object.entries(VULGAR)) {
    if (Math.abs(rest - value) <= 0.02) return `${whole || ''}${sign}`;
  }
  return String(Number(q.toFixed(q < 1 ? 2 : 1)));
}
const PLURALS: Record<string, string> = { pinch: 'pinches', bunch: 'bunches' };
export function formatAmount(a: { quantity: number | null; unit: string }): string {
  if (a.quantity === null) return '';
  const unit = a.unit && !SIZES[a.unit] && a.quantity > 1 ? (PLURALS[a.unit] ?? `${a.unit}s`) : a.unit;
  return `${formatQuantity(a.quantity)}${unit && ` ${unit}`}`;
}

/** 2 dl + 1 tbsp + 3 pieces -> "2¼ dl" and "3". Units that can't be converted stay apart. */
export function sumAmounts(amounts: readonly Pick<Amount, 'quantity' | 'unit'>[]): { quantity: number; unit: string }[] {
  const groups = Map.groupBy(amounts.filter((a) => a.quantity !== null), (a) => SIZES[a.unit]?.[0] ?? a.unit);
  return [...groups].map(([dimension, list]) => {
    const unit = list[0]!.unit;
    if (list.every((a) => a.unit === unit)) return { quantity: list.reduce((n, a) => n + a.quantity!, 0), unit };
    const total = list.reduce((n, a) => n + a.quantity! * SIZES[a.unit]![1], 0);
    const target = dimension === 'mass' ? (total >= 1000 ? 'kg' : 'g') : total >= 1000 ? 'l' : total >= 100 ? 'dl' : 'ml';
    return { quantity: total / SIZES[target]![1], unit: target };
  });
}
export const amountText = (amounts: readonly Pick<Amount, 'quantity' | 'unit'>[]): string => sumAmounts(amounts).map(formatAmount).join(' + ');

export type StepTimer = { seconds: number; label: string };
/** "simmer for 20-25 minutes" -> 20 minutes. The lower number, so nothing burns. */
export function stepTimers(step: string): StepTimer[] {
  const found: StepTimer[] = [];
  const re = /(\d+(?:[.,]\d+)?|½)(?:\s*(?:[-–]|to|till)\s*\d+(?:[.,]\d+)?)?\s*(sekunder|sekund|sek|seconds?|secs?|minuter|minut|minutes?|mins?|timmar|timme|tim|hours?|hrs?|h)(?!\p{L})/giu;
  for (const m of step.matchAll(re)) {
    const n = m[1] === '½' ? 0.5 : Number(m[1]!.replace(',', '.'));
    const unit = m[2]!.toLowerCase();
    const size = unit.startsWith('s') ? 1 : unit.startsWith('m') ? 60 : 3600;
    const seconds = Math.round(n * size);
    if (seconds <= 0 || seconds > 24 * 3600 || found.some((f) => f.seconds === seconds)) continue;
    found.push({ seconds, label: `${m[1]} ${size === 1 ? 's' : size === 60 ? 'min' : 'h'}` });
  }
  return found;
}

/** Staples that were never given a level (salt, oil) are assumed to be at home. */
export const isAvailable = (i: Pick<Ingredient, 'stock' | 'staple'>): boolean => (i.stock === null ? i.staple : i.stock !== 'out');

export type Coverage = { needed: number; missing: Ingredient[]; share: number };
export function coverage(recipe: Pick<Recipe, 'ingredients'>, byId: ReadonlyMap<string, Ingredient>): Coverage {
  const ids = new Set(recipe.ingredients.flatMap((i) => (i.ingredientId && !i.optional ? i.ingredientId : [])));
  const all = [...ids].flatMap((id) => byId.get(id) ?? []);
  const missing = all.filter((i) => !isAvailable(i));
  return { needed: all.length, missing, share: all.length === 0 ? 0 : 1 - missing.length / all.length };
}

export const STOCK_LEVELS: readonly StockLevel[] = ['plenty', 'low', 'out'];
