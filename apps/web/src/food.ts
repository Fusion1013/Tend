import { linkLines, matchIngredient, newIngredient as makeIngredient, type Line } from '@tend/content';
import { DAY, coverage, dayDiff, ingredientKey, parseDay } from '@tend/core';
import type { Amount, Ingredient, Op, Recipe, RecipeIngredient, ShoppingItem, StockLevel } from '@tend/schema';
import { changed, newRow, now, removed, saveIngredient, saveItem, saveRecipe } from './db/db.ts';
import type { Home } from './home.ts';

export const CATEGORY_NAMES: Record<Ingredient['category'], string> = {
  produce: 'Fruit and vegetables', bakery: 'Bread', meat: 'Meat, fish and tofu', dairy: 'Dairy and eggs', dry: 'Dry goods', canned: 'Cans, oils and sauces',
  spices: 'Spices', drinks: 'Drinks', frozen: 'Frozen', household: 'Household', other: 'Other',
};
export const LOCATION_NAMES: Record<Ingredient['location'], string> = {
  fridge: 'Fridge', freezer: 'Freezer', pantry: 'Pantry', spices: 'Spice rack', household: 'Household',
};

export const newIngredient = (name: string, o: Partial<Ingredient> = {}): Ingredient => makeIngredient(name, now(), o);

/** The existing ingredient with this name, or a new one that still has to be saved. */
export function findOrCreate(name: string, all: readonly Ingredient[]): { ingredient: Ingredient; ops: Op[] } {
  const found = matchIngredient(name, all).match;
  if (found) return { ingredient: found, ops: [] };
  const ingredient = newIngredient(name);
  return { ingredient, ops: [saveIngredient(ingredient)] };
}

export type ListEntry = { ingredient: Ingredient; rows: ShoppingItem[]; amounts: Amount[]; checked: boolean };
/** One line per ingredient, also when two devices each added it. */
export function shoppingList(home: Home): ListEntry[] {
  return [...Map.groupBy(home.items, (i) => `${i.ingredientId}${i.checkedAt === null}`).values()].flatMap((rows) => {
    const ingredient = home.ingredient.get(rows[0]!.ingredientId);
    return ingredient ? [{ ingredient, rows, amounts: rows.flatMap((r) => r.amounts), checked: rows[0]!.checkedAt !== null }] : [];
  });
}
/** Adding the same recipe twice replaces its amounts instead of doubling them. */
export function addToList(items: readonly ShoppingItem[], ingredientId: string, amounts: Amount[]): Op {
  const row = items.find((i) => i.ingredientId === ingredientId && i.checkedAt === null);
  if (!row) return saveItem({ ...newRow(), ingredientId, amounts, checkedAt: null });
  const recipes = new Set(amounts.flatMap((a) => a.recipeId ?? []));
  return saveItem(changed(row, { amounts: [...row.amounts.filter((a) => !a.recipeId || !recipes.has(a.recipeId)), ...amounts].slice(-50) }));
}

/** Sets the level. A staple that is out goes on the shopping list by itself. */
export function setStock(home: Home, i: Ingredient, stock: StockLevel | null): { ops: Op[]; listed: boolean } {
  const listed = stock === 'out' && i.staple && !home.items.some((x) => x.ingredientId === i.id && x.checkedAt === null);
  const ops = [saveIngredient(changed(i, {
    stock, bestBefore: stock === 'out' ? null : i.bestBefore, restockedAt: stock === 'plenty' && i.stock !== 'plenty' ? now() : i.restockedAt,
  }))];
  return { ops: listed ? [...ops, addToList(home.items, i.id, [])] : ops, listed };
}

export function finishTrip(home: Home): { ops: Op[]; count: number } {
  const bought = shoppingList(home).filter((x) => x.checked);
  return { count: bought.length, ops: bought.flatMap((x) => [
    ...x.rows.map((r) => saveItem(removed(r))),
    saveIngredient(changed(x.ingredient, { stock: 'plenty', restockedAt: now(), bestBefore: null })),
  ]) };
}

export type RankedRecipe = { recipe: Recipe; share: number; missing: Ingredient[]; last: number | null; usesSoon: Ingredient[]; text: string };
/** Best match with what is at home first. Food that is about to expire moves a recipe up. */
export function rankRecipes(home: Home): RankedRecipe[] {
  const soon = new Set(home.ingredients.filter((i) => i.bestBefore && i.stock && i.stock !== 'out' && dayDiff(parseDay(i.bestBefore), home.at) <= 3).map((i) => i.id));
  const score = (r: RankedRecipe) => r.share + (r.usesSoon.length > 0 ? 0.2 : 0);
  return home.recipes.map((recipe) => {
    const { needed, missing, share } = coverage(recipe, home.ingredient);
    const usesSoon = [...soon].filter((id) => recipe.ingredients.some((i) => i.ingredientId === id)).map((id) => home.ingredient.get(id)!);
    const names = missing.map((m) => m.name.toLowerCase());
    const text = needed === 0 ? 'No ingredients yet'
      : usesSoon.length > 0 && share >= 0.5 ? `Uses up ${usesSoon.map((i) => i.name.toLowerCase()).join(', ')}${names.length > 0 ? `, missing ${names.length}` : ''}`
        : names.length === 0 ? 'You have everything'
          : names.length <= 3 ? `Missing ${names.join(', ')}` : `Missing ${names.length} of ${needed}`;
    return { recipe, share, missing, last: home.cooked.get(recipe.id)?.last ?? null, usesSoon, text };
  }).sort((a, b) => score(b) - score(a) || (b.recipe.rating ?? 3) - (a.recipe.rating ?? 3) || (a.last ?? 0) - (b.last ?? 0));
}
/** A favourite that hasn't been on the table for a while. */
export function forgotten(home: Home): { recipe: Recipe; months: number } | null {
  const old = home.recipes.flatMap((recipe) => {
    const last = home.cooked.get(recipe.id)?.last;
    return (recipe.rating ?? 0) >= 4 && last && home.at - last > 45 * DAY ? [{ recipe, last }] : [];
  }).sort((a, b) => a.last - b.last)[0];
  return old ? { recipe: old.recipe, months: Math.max(1, Math.round((home.at - old.last) / (30 * DAY))) } : null;
}

/** Links every line to an ingredient, and saves the new ones. */
export function linkRecipe(lines: Line[], same: Record<string, string>, old: readonly RecipeIngredient[], all: readonly Ingredient[]) {
  const { ingredients, touched } = linkLines(lines, same, old, all, now());
  return { ingredients, ops: touched.map(saveIngredient) };
}

/** Makes `from` the same thing as `to` everywhere, then removes it. */
export function mergeIngredient(home: Home, from: Ingredient, to: Ingredient): Op[] {
  return [
    saveIngredient(changed(to, { aliases: [...new Set([...to.aliases, ...from.aliases, ingredientKey(from.name)])].slice(-100), stock: to.stock ?? from.stock, staple: to.staple || from.staple })),
    ...home.recipes.filter((r) => r.ingredients.some((i) => i.ingredientId === from.id)).map((r) => saveRecipe(changed(r, {
      ingredients: r.ingredients.map((i) => (i.ingredientId === from.id ? { ...i, ingredientId: to.id } : i)),
    }))),
    ...home.items.filter((i) => i.ingredientId === from.id).map((i) => saveItem(changed(i, { ingredientId: to.id }))),
    saveIngredient(removed(from)),
  ];
}
