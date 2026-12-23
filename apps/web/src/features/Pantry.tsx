import { useState, type FormEvent } from 'react';
import { ingredientKey, uuidv7 } from '@tend/core';
import { CATEGORIES, LOCATIONS, type Ingredient, type StockLevel } from '@tend/schema';
import { changed, newEvent, removed, saveIngredient, saveItem, write } from '../db/db.ts';
import { CATEGORY_NAMES, LOCATION_NAMES, mergeIngredient, setStock } from '../food.ts';
import { useApp } from '../home.ts';
import { Check, Field, Sheet } from '../ui.tsx';

const LEVELS: StockLevel[] = ['plenty', 'low', 'out'];
export function StockPicker({ name, value, onChange, labels = ['Plenty', 'Low', 'Out'] }: {
  name: string; value: StockLevel | null; onChange: (level: StockLevel) => void; labels?: [string, string, string];
}) {
  return (
    <div role="group" aria-label={`Stock of ${name}`} className="flex shrink-0 overflow-hidden rounded-xl border border-line text-sm">
      {LEVELS.map((l, i) => (
        <button key={l} type="button" aria-pressed={value === l} onClick={() => onChange(l)}
          className={`min-h-11 px-2.5 ${i > 0 ? 'border-l border-line' : ''} ${value !== l ? 'text-soft' : l === 'plenty' ? 'bg-leaf text-onleaf' : 'bg-amber text-onleaf'}`}>{labels[i]}</button>
      ))}
    </div>
  );
}

export function IngredientSheet({ id }: { id: string }) {
  const { home, close, log } = useApp();
  const i = home.ingredient.get(id);
  const [f, setF] = useState(() => ({
    name: i?.name ?? '', category: i?.category ?? 'other', location: i?.location ?? 'pantry', stock: i?.stock ?? null, staple: i?.staple ?? false, bestBefore: i?.bestBefore ?? '',
  }));
  const [other, setOther] = useState('');
  if (!i) return null;
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const rows = home.items.filter((x) => x.ingredientId === id);
  const recipes = home.recipes.filter((r) => r.ingredients.some((x) => x.ingredientId === id));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = f.name.trim();
    if (!name) return;
    const key = ingredientKey(name);
    const edited: Ingredient = { ...i, name, category: f.category, location: f.location, staple: f.staple, bestBefore: f.bestBefore || null,
      aliases: i.aliases.includes(key) ? i.aliases : [...i.aliases, key].slice(-100) };
    void write(...(f.stock === i.stock ? [saveIngredient(changed(edited))] : setStock(home, edited, f.stock).ops));
    close();
  };
  return (
    <Sheet title={i.name} onClose={close}>
      {rows.length > 0 && (
        <button className="btn-quiet" onClick={() => { log([], `${i.name} taken off the list`, rows.map((r) => saveItem(removed(r)))); close(); }}>Remove from the shopping list</button>
      )}
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Name"><input className="field" required maxLength={100} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Store section">
            <select className="field" value={f.category} onChange={(e) => set({ category: e.target.value as Ingredient['category'] })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_NAMES[c]}</option>)}
            </select>
          </Field>
          <Field label="Kept in">
            <select className="field" value={f.location} onChange={(e) => set({ location: e.target.value as Ingredient['location'] })}>
              {LOCATIONS.map((l) => <option key={l} value={l}>{LOCATION_NAMES[l]}</option>)}
            </select>
          </Field>
        </div>
        <div className="flex items-center justify-between gap-3"><span>At home</span><StockPicker name={i.name} value={f.stock} onChange={(stock) => set({ stock })} /></div>
        <Check label="Always keep at home. Goes on the shopping list when it's out." checked={f.staple} onChange={(staple) => set({ staple })} />
        <Field label="Best before" hint="Optional. You get a reminder the day before."><input className="field" type="date" value={f.bestBefore} onChange={(e) => set({ bestBefore: e.target.value })} /></Field>
        <button className="btn">Save</button>
      </form>
      {recipes.length > 0 && <p className="text-sm text-soft">Used in {recipes.map((r) => r.title).join(', ')}</p>}
      <form className="flex items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const target = home.ingredient.get(other);
        if (target && confirm(`Replace ${i.name} with ${target.name} everywhere?`)) { log([], `${i.name} is now ${target.name}`, mergeIngredient(home, i, target)); close(); }
      }}>
        <div className="min-w-0 flex-1"><Field label="The same as another ingredient?">
          <select className="field" required value={other} onChange={(e) => setOther(e.target.value)}>
            <option value="">Choose</option>
            {home.ingredients.filter((x) => x.id !== id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field></div>
        <button className="btn-quiet">Merge</button>
      </form>
      {(i.stock !== null || i.staple) && (
        <button className="min-h-11 text-amber" onClick={() => {
          log([], `${i.name} removed from the pantry`, [saveIngredient(changed(i, { stock: null, staple: false, bestBefore: null }))]);
          close();
        }}>Remove from pantry</button>
      )}
    </Sheet>
  );
}

/** Goes through the pantry one thing at a time. */
export function SweepSheet() {
  const { home, close, log } = useApp();
  const [ids] = useState(() => LOCATIONS.flatMap((l) => home.ingredients.filter((i) => i.location === l && i.stock !== null).map((i) => i.id)));
  const [n, setN] = useState(0);
  const i = home.ingredient.get(ids[n] ?? '');
  const finish = (count: number) => {
    if (count > 0) log([newEvent(uuidv7(), 'swept', { count }, undefined, 'pantry')], 'Pantry checked');
    close();
  };
  if (!i) return null;
  const pick = (level: StockLevel) => {
    if (level !== i.stock) void write(...setStock(home, i, level).ops);
    if (n + 1 >= ids.length) finish(n + 1);
    else setN(n + 1);
  };
  return (
    <Sheet title="Quick pantry check" onClose={close}>
      <div className="grid gap-1 py-6 text-center">
        <span className="text-sm text-soft">{LOCATION_NAMES[i.location]}, {n + 1} of {ids.length}</span>
        <strong className="text-3xl font-semibold">{i.name}</strong>
        <span className="text-soft">Was: {i.stock}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button className="btn" onClick={() => pick('plenty')}>Plenty</button>
        <button className="btn-quiet" onClick={() => pick('low')}>Low</button>
        <button className="btn-quiet" onClick={() => pick('out')}>Out</button>
      </div>
      {n > 0 && <button className="min-h-11 text-soft" onClick={() => finish(n)}>That's enough for now</button>}
    </Sheet>
  );
}
