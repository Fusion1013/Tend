import { ingredientKey, parseIngredient, uuidv7 } from '@tend/core';
import type { Ingredient, RecipeIngredient } from '@tend/schema';
import { describeIngredient, matchIngredient } from './ingredients.ts';

export const newIngredient = (name: string, at: number, o: Partial<Ingredient> = {}): Ingredient => ({
  id: uuidv7(at), createdAt: at, updatedAt: at, deletedAt: null, stock: null, bestBefore: null, restockedAt: null, ...describeIngredient(name), ...o,
});

export type Line = { raw: string; key: string; name: string; heading: boolean; known: Ingredient | null; maybe: Ingredient | null };
export function readLines(text: string, all: readonly Ingredient[]): Line[] {
  return text.split('\n').map((l) => l.trim().slice(0, 300)).filter(Boolean).slice(0, 100).map((raw) => {
    if (raw.endsWith(':') || /^(?:till|för|for|to)\s/i.test(raw)) return { raw, key: '', name: '', heading: true, known: null, maybe: null };
    const { name } = parseIngredient(raw);
    const { match, maybe } = matchIngredient(name, all);
    return { raw, key: ingredientKey(name), name, heading: false, known: match, maybe };
  });
}
/**
 * Links every line to an ingredient. `same` holds the "is this the same?" questions answered with yes.
 * `touched` are the new or changed ingredients, which still have to be saved.
 */
export function linkLines(
  lines: Line[], same: Record<string, string>, old: readonly RecipeIngredient[], all: readonly Ingredient[], at: number,
): { ingredients: RecipeIngredient[]; touched: Ingredient[] } {
  const pool = new Map(all.map((i) => [i.id, i]));
  const touched = new Set<string>();
  const ingredients = lines.map((l): RecipeIngredient => {
    const before = old.find((o) => o.raw === l.raw);
    if (before && (before.ingredientId === null || pool.has(before.ingredientId))) return before;
    if (l.heading) return { raw: l.raw, ingredientId: null, quantity: null, unit: '', note: '', optional: false };
    const { name, ...amount } = parseIngredient(l.raw);
    const chosen = same[l.key] ? pool.get(same[l.key]!) : undefined;
    let target = chosen ?? matchIngredient(name, [...pool.values()]).match;
    if (chosen && !chosen.aliases.includes(l.key)) { // no need to ask next time
      target = { ...chosen, aliases: [...chosen.aliases, l.key].slice(-100), updatedAt: Math.max(at, chosen.updatedAt + 1) };
    }
    target ??= newIngredient(name, at);
    if (pool.get(target.id) !== target) {
      pool.set(target.id, target);
      touched.add(target.id);
    }
    return { raw: l.raw, ingredientId: target.id, ...amount, quantity: amount.quantity === null ? null : Math.min(amount.quantity, 1e6), note: amount.note.slice(0, 300) };
  });
  return { ingredients, touched: [...touched].map((id) => pool.get(id)!) };
}
