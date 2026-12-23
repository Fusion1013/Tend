import { useState, type FormEvent } from 'react';
import { catalogNames } from '@tend/content';
import { amountText, dayDiff, parseDay, parseIngredient, uuidv7 } from '@tend/core';
import { CATEGORIES, LOCATIONS } from '@tend/schema';
import { changed, newEvent, now, saveItem, write } from '../db/db.ts';
import { CATEGORY_NAMES, LOCATION_NAMES, addToList, findOrCreate, finishTrip, forgotten, rankRecipes, setStock, shoppingList, type ListEntry } from '../food.ts';
import { useApp, type FoodTab } from '../home.ts';
import { FreshnessBar, useWakeLock } from '../ui.tsx';
import { StockPicker } from './Pantry.tsx';

const TABS: Record<FoodTab, string> = { recipes: 'Recipes', shopping: 'Shopping', pantry: 'Pantry' };

export function Food({ tab }: { tab: FoodTab }) {
  const { showFood } = useApp();
  return (
    <main className="grid gap-4">
      <h1 className="text-2xl font-semibold">Food</h1>
      <div role="group" aria-label="Food" className="flex gap-2">
        {(Object.keys(TABS) as FoodTab[]).map((t) => (
          <button key={t} className="chip flex-1" aria-pressed={tab === t} onClick={() => showFood(t)}>{TABS[t]}</button>
        ))}
      </div>
      {tab === 'recipes' && <Recipes />}
      {tab === 'shopping' && <Shopping />}
      {tab === 'pantry' && <Pantry />}
    </main>
  );
}

function Recipes() {
  const { home, open } = useApp();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = rankRecipes(home).filter(({ recipe: r }) => !q || r.title.toLowerCase().includes(q) || r.tags.some((t) => t.includes(q))
    || r.ingredients.some((i) => home.ingredient.get(i.ingredientId ?? '')?.name.toLowerCase().includes(q)));
  const old = q ? null : forgotten(home);
  return (
    <>
      <button className="btn" onClick={() => open({ kind: 'recipeEdit', id: null })}>Add a recipe</button>
      {home.recipes.length === 0
        ? <p className="text-soft">Paste a link from a recipe site, or write your own. Tend then shows what you can cook with what's at home.</p>
        : <input className="field" type="search" aria-label="Search recipes" placeholder="Search by name, tag or ingredient" value={query} onChange={(e) => setQuery(e.target.value)} />}
      {old && (
        <button className="btn-quiet text-left" onClick={() => open({ kind: 'recipe', id: old.recipe.id })}>
          You haven't made {old.recipe.title} in {old.months === 1 ? 'over a month' : `${old.months} months`}, and you rated it {old.recipe.rating} out of 5
        </button>
      )}
      {list.length > 0 ? (
        <ul className="card divide-y divide-line overflow-hidden">
          {list.map(({ recipe: r, share, text }) => (
            <li key={r.id}>
              <button className="flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left" onClick={() => open({ kind: 'recipe', id: r.id })}>
                <span className="min-w-0 flex-1"><span className="block truncate">{r.title}</span><span className="block truncate text-sm text-soft">{text}</span></span>
                <FreshnessBar value={share} />
              </button>
            </li>
          ))}
        </ul>
      ) : q && <p className="text-soft">No recipes match "{query.trim()}".</p>}
    </>
  );
}

const Names = () => {
  const { home } = useApp();
  return <datalist id="ingredient-names">{[...new Set([...home.ingredients.map((i) => i.name), ...catalogNames])].map((n) => <option key={n} value={n} />)}</datalist>;
};

function Shopping() {
  const { home, open, log } = useApp();
  const [text, setText] = useState('');
  const list = shoppingList(home);
  const left = list.filter((x) => !x.checked);
  const checked = list.filter((x) => x.checked);
  useWakeLock(list.length > 0);
  const low = home.ingredients.filter((i) => i.staple && (i.stock === 'low' || i.stock === 'out') && !list.some((x) => x.ingredient.id === i.id));

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const { name, quantity, unit } = parseIngredient(text.slice(0, 100));
    const { ingredient, ops } = findOrCreate(name, home.ingredients);
    void write(...ops, addToList(home.items, ingredient.id, quantity === null ? [] : [{ quantity, unit, recipeId: null }]));
    setText('');
  };
  const toggle = (x: ListEntry) => write(...x.rows.map((r) => saveItem(changed(r, { checkedAt: x.checked ? null : now() }))));
  const row = (x: ListEntry) => {
    const amount = amountText(x.amounts);
    const from = [...new Set(x.amounts.flatMap((a) => home.recipes.find((r) => r.id === a.recipeId)?.title ?? []))].join(', ');
    return (
      <li key={x.rows[0]!.id} className="flex items-center">
        <label className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-4 py-2 pl-4">
          <input type="checkbox" className="size-6 shrink-0 accent-leaf" checked={x.checked} onChange={() => void toggle(x)} />
          <span className={`min-w-0 ${x.checked ? 'text-soft line-through' : ''}`}>
            <span className="block truncate">{x.ingredient.name}{amount && <span className="text-soft">, {amount}</span>}</span>
            {from && !x.checked && <span className="block truncate text-sm text-soft">{from}</span>}
          </span>
        </label>
        <button aria-label={`Edit ${x.ingredient.name}`} className="min-h-14 shrink-0 px-4 text-sm text-soft" onClick={() => open({ kind: 'ingredient', id: x.ingredient.id })}>Edit</button>
      </li>
    );
  };
  return (
    <>
      <form className="flex gap-2" onSubmit={add}>
        <input className="field" aria-label="Add to the shopping list" placeholder="2 l milk" list="ingredient-names" autoComplete="off" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-quiet shrink-0">Add</button>
      </form>
      <Names />
      {low.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Running low</h2>
          <div className="flex flex-wrap gap-2">
            {low.map((i) => <button key={i.id} className="chip" onClick={() => void write(addToList(home.items, i.id, []))}>Add {i.name.toLowerCase()}</button>)}
          </div>
        </section>
      )}
      {list.length === 0 && <p className="text-soft">The list is empty.</p>}
      {CATEGORIES.map((c) => {
        const own = left.filter((x) => x.ingredient.category === c);
        return own.length > 0 && (
          <section key={c}><h2 className="mb-1 text-sm font-semibold text-soft">{CATEGORY_NAMES[c]}</h2><ul className="card divide-y divide-line">{own.map(row)}</ul></section>
        );
      })}
      {checked.length > 0 && (
        <>
          <section><h2 className="mb-1 text-sm font-semibold text-soft">In the basket</h2><ul className="card divide-y divide-line">{checked.map(row)}</ul></section>
          <button className="btn" onClick={() => {
            const { ops, count } = finishTrip(home);
            log([newEvent(uuidv7(), 'shopped', { items: count }, undefined, 'shopping')], 'Shopping done', ops);
          }}>Done shopping</button>
          <p className="text-sm text-soft">What's in the basket moves to your pantry.{left.length > 0 && ' The rest stays on the list.'}</p>
        </>
      )}
    </>
  );
}

function Pantry() {
  const { home, open, log } = useApp();
  const [text, setText] = useState('');
  const here = home.ingredients.filter((i) => i.stock !== null || i.staple);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const { ingredient, ops } = findOrCreate(parseIngredient(text).name.slice(0, 100), home.ingredients);
    void write(...ops, ...setStock(home, ingredient, 'plenty').ops);
    setText('');
  };
  return (
    <>
      <form className="flex gap-2" onSubmit={add}>
        <input className="field" aria-label="Add something you have" placeholder="Something you have" list="ingredient-names" autoComplete="off" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn-quiet shrink-0">Add</button>
      </form>
      <Names />
      {here.length === 0 && <p className="text-soft">What you buy lands here by itself. You can also add what you already have.</p>}
      {here.some((i) => i.stock !== null) && <button className="btn-quiet" onClick={() => open({ kind: 'sweep' })}>Quick pantry check</button>}
      {LOCATIONS.map((l) => {
        const own = here.filter((i) => i.location === l);
        return own.length > 0 && (
          <section key={l}>
            <h2 className="mb-1 text-sm font-semibold text-soft">{LOCATION_NAMES[l]}</h2>
            <ul className="card divide-y divide-line">
              {own.map((i) => {
                const days = i.bestBefore ? dayDiff(parseDay(i.bestBefore), home.at) : null;
                return (
                  <li key={i.id} className="flex items-center gap-2 pr-2">
                    <button className="min-h-14 min-w-0 flex-1 py-2 pl-4 text-left" onClick={() => open({ kind: 'ingredient', id: i.id })}>
                      <span className="block truncate">{i.name}</span>
                      {days !== null && (
                        <span className={`block text-sm ${days <= 3 ? 'text-amber' : 'text-soft'}`}>
                          {days < 0 ? 'Past best before' : days === 0 ? 'Best before today' : `${days} ${days === 1 ? 'day' : 'days'} left`}
                        </span>
                      )}
                      {i.stock === null && <span className="block text-sm text-soft">Assumed at home</span>}
                    </button>
                    <StockPicker name={i.name} value={i.stock} onChange={(level) => {
                      const { ops, listed } = setStock(home, i, level);
                      log([], `${i.name}: ${level}${listed ? ', on the shopping list' : ''}`, ops);
                    }} />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}
