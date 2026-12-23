import { readLines } from '@tend/content';
import { useState, type FormEvent } from 'react';
import { formatAmount, isAvailable, parseIngredient } from '@tend/core';
import type { Recipe, RecipeDraft, RecipeIngredient } from '@tend/schema';
import { ApiError, api, errorText } from '../api.ts';
import { changed, newEvent, newRow, removed, saveRecipe, write } from '../db/db.ts';
import { addToList, linkRecipe, rankRecipes } from '../food.ts';
import { useApp } from '../home.ts';
import { Field, Sheet } from '../ui.tsx';
import { agoText } from './TaskRow.tsx';

/** The line as written, or with the amount recalculated for another number of servings. */
export function lineText(i: RecipeIngredient, scale: number): string {
  if (scale === 1 || i.quantity === null) return i.raw;
  return `${formatAmount({ quantity: i.quantity * scale, unit: i.unit })} ${parseIngredient(i.raw).name}${i.note && `, ${i.note}`}`;
}
const timeText = (r: Recipe) => {
  const total = (r.prepMin ?? 0) + (r.cookMin ?? 0);
  return total === 0 ? '' : total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ''}`;
};

export function RecipeSheet({ id }: { id: string }) {
  const { home, open, close, log } = useApp();
  const entry = rankRecipes(home).find((r) => r.recipe.id === id);
  const [servings, setServings] = useState(entry?.recipe.servings ?? 1);
  if (!entry) return null;
  const { recipe: r, missing } = entry;
  const scale = servings / r.servings;
  const cooked = home.cooked.get(id);
  const onList = (ingredientId: string) => home.items.some((x) => x.ingredientId === ingredientId && x.checkedAt === null);
  const toAdd = missing.filter((m) => !onList(m.id));
  const step = (d: number) => setServings(Math.min(100, Math.max(1, Math.round(servings) + d)));

  return (
    <Sheet title={r.title} onClose={close}>
      <p className="text-soft">
        {[timeText(r), r.rating && `rated ${r.rating} of 5`, cooked ? `cooked ${cooked.count === 1 ? 'once' : `${cooked.count} times`}, last ${agoText(cooked.last, home.at)}` : 'not cooked yet', ...r.tags].filter(Boolean).join(', ')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn" onClick={() => open(r.steps.length > 0 ? { kind: 'cook', id, servings } : { kind: 'cooked', id })}>{r.steps.length > 0 ? 'Start cooking' : 'Cooked it'}</button>
        {r.steps.length > 0 && <button className="btn-quiet" onClick={() => open({ kind: 'cooked', id })}>Cooked it</button>}
      </div>
      <section className="grid gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Ingredients</h3>
          <div className="flex items-center">
            <button className="size-11 text-xl" aria-label="Fewer servings" onClick={() => step(-1)}>−</button>
            <span aria-live="polite">{servings} {servings === 1 ? 'serving' : 'servings'}</span>
            <button className="size-11 text-xl" aria-label="More servings" onClick={() => step(1)}>+</button>
          </div>
        </div>
        <ul className="grid gap-1.5">
          {r.ingredients.map((i, n) => {
            const ingredient = home.ingredient.get(i.ingredientId ?? '');
            if (!ingredient) return <li key={n} className="mt-2 font-medium">{i.raw}</li>;
            const state = isAvailable(ingredient) ? '' : onList(ingredient.id) ? 'on the list' : i.optional ? 'optional' : 'missing';
            return (
              <li key={n} className="flex justify-between gap-3">
                <span>{lineText(i, scale)}</span>{state && <span className="shrink-0 text-sm text-soft">{state}</span>}
              </li>
            );
          })}
        </ul>
        {toAdd.length > 0 && (
          <button className="btn-quiet" onClick={() => log([], `${toAdd.length} ${toAdd.length === 1 ? 'thing' : 'things'} added to the list`, toAdd.map((m) =>
            addToList(home.items, m.id, r.ingredients.filter((i) => i.ingredientId === m.id && !i.optional)
              .map((i) => ({ quantity: i.quantity === null ? null : i.quantity * scale, unit: i.unit, recipeId: r.id })))))}>
            Add {toAdd.length} missing to the shopping list
          </button>
        )}
      </section>
      {r.steps.length > 0 && (
        <section><h3 className="mb-2 font-semibold">Steps</h3><ol className="grid list-decimal gap-2 pl-6">{r.steps.map((s, n) => <li key={n}>{s}</li>)}</ol></section>
      )}
      {r.notes && <section><h3 className="font-semibold">Notes</h3><p className="whitespace-pre-wrap">{r.notes}</p></section>}
      {r.sourceUrl && <a className="py-2 text-leaf underline" href={r.sourceUrl} target="_blank" rel="noreferrer">Original on {new URL(r.sourceUrl).hostname.replace(/^www\./, '')}</a>}
      <button className="btn-quiet" onClick={() => open({ kind: 'recipeEdit', id })}>Edit recipe</button>
    </Sheet>
  );
}

const empty = { title: '', servings: '4', prep: '', cook: '', tags: '', ingredients: '', steps: '', notes: '', sourceUrl: '' };
const minutes = (s: string) => (s === '' ? null : Math.min(10_000, Math.round(Number(s))));

export function RecipeEditor({ id }: { id: string | null }) {
  const { home, open, close, log } = useApp();
  const old = home.recipes.find((r) => r.id === id);
  const [f, setF] = useState(() => (old ? {
    title: old.title, servings: String(old.servings), prep: String(old.prepMin ?? ''), cook: String(old.cookMin ?? ''), tags: old.tags.join(', '),
    ingredients: old.ingredients.map((i) => i.raw).join('\n'), steps: old.steps.join('\n\n'), notes: old.notes, sourceUrl: old.sourceUrl ?? '',
  } : empty));
  const [dirty, setDirty] = useState(false);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  /** Answers to "is this the same?": ingredient key -> existing id, or '' for no */
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const set = (patch: Partial<typeof f>) => { setF((prev) => ({ ...prev, ...patch })); setDirty(true); };
  const lines = readLines(f.ingredients, home.ingredients);
  const questions = lines.filter((l, i) => l.maybe && answers[l.key] === undefined && lines.findIndex((x) => x.key === l.key) === i && !old?.ingredients.some((o) => o.raw === l.raw));

  const load = async (e: FormEvent) => {
    e.preventDefault();
    const url = /https?:\/\/\S+/.exec(link)?.[0] ?? `https://${link.trim()}`;
    const same = home.recipes.find((r) => r.sourceUrl === url);
    if (same) return setMessage(`You already have this one: ${same.title}`);
    setBusy(true);
    setMessage('');
    try {
      const d = await api<RecipeDraft>('/recipes/import', { url });
      set({
        title: d.title, servings: String(d.servings ?? 4), prep: String(d.prepMin ?? ''), cook: String(d.cookMin ?? ''), tags: d.tags.join(', '),
        ingredients: d.ingredients.join('\n'), steps: d.steps.join('\n\n'), sourceUrl: d.sourceUrl,
      });
      setMessage('Imported. Have a quick look, then save.');
    } catch (err) {
      setMessage(err instanceof ApiError ? `${err.message}.` : `${errorText(err)}. Importing needs a connection.`);
    }
    setBusy(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    const { ingredients, ops } = linkRecipe(lines, answers, old?.ingredients ?? [], home.ingredients);
    const values = {
      title: f.title.trim(), sourceUrl: f.sourceUrl || null, servings: Number(f.servings), prepMin: minutes(f.prep), cookMin: minutes(f.cook),
      tags: [...new Set(f.tags.split(',').map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20),
      ingredients, steps: f.steps.split('\n').map((s) => s.trim().slice(0, 3000)).filter(Boolean).slice(0, 60), notes: f.notes.trim(),
    };
    const recipe = old ? changed(old, values) : { ...newRow(), ...values, rating: null };
    if (old) void write(...ops, saveRecipe(recipe)).then(() => open({ kind: 'recipe', id: recipe.id }));
    else {
      log([newEvent(recipe.id, 'created', { via: f.sourceUrl ? 'import' : 'manual' }, undefined, 'recipe')], `${recipe.title} added`, [...ops, saveRecipe(recipe)]);
      close();
    }
  };
  return (
    <Sheet title={old ? 'Edit recipe' : 'Add a recipe'} onClose={close} confirmClose={dirty && 'Close without saving this recipe?'}>
      {!old && (
        <form className="flex items-end gap-2" onSubmit={(e) => void load(e)}>
          <div className="min-w-0 flex-1"><Field label="Link to a recipe"><input className="field" required inputMode="url" autoCapitalize="none" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} /></Field></div>
          <button className="btn shrink-0" disabled={busy}>{busy ? 'Reading' : 'Import'}</button>
        </form>
      )}
      <p role="status" className={!message ? 'hidden' : message.startsWith('Imported') ? 'text-leaf' : 'text-amber'}>{message}</p>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Title"><input className="field" required maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Servings"><input className="field" type="number" inputMode="decimal" required min={0.5} max={100} step="any" value={f.servings} onChange={(e) => set({ servings: e.target.value })} /></Field>
          <Field label="Prep (min)"><input className="field" type="number" inputMode="numeric" min={0} max={10000} value={f.prep} onChange={(e) => set({ prep: e.target.value })} /></Field>
          <Field label="Cook (min)"><input className="field" type="number" inputMode="numeric" min={0} max={10000} value={f.cook} onChange={(e) => set({ cook: e.target.value })} /></Field>
        </div>
        <Field label="Ingredients, one per line">
          <textarea className="field" rows={Math.min(14, Math.max(5, lines.length + 1))} placeholder={'200 g spaghetti\n2 cloves garlic, minced\n3 dl grädde'} value={f.ingredients} onChange={(e) => set({ ingredients: e.target.value })} />
        </Field>
        {questions.map((l) => (
          <div key={l.key} className="card flex flex-wrap items-center gap-2 p-3">
            <span className="flex-1">Is "{l.name}" the same as {l.maybe!.name}?</span>
            <button type="button" className="btn-quiet" onClick={() => setAnswers({ ...answers, [l.key]: l.maybe!.id })}>Yes</button>
            <button type="button" className="btn-quiet" onClick={() => setAnswers({ ...answers, [l.key]: '' })}>No</button>
          </div>
        ))}
        {lines.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer content-center text-soft">How Tend reads these ({lines.filter((l) => !l.heading).length})</summary>
            <ul className="text-sm">
              {lines.map((l, n) => {
                const p = parseIngredient(l.raw);
                const linked = l.known ?? home.ingredient.get(answers[l.key] ?? '');
                return <li key={n}>{l.heading ? <strong className="font-medium">{l.raw}</strong> : <>{linked?.name ?? p.name}<span className="text-soft">{[formatAmount(p), p.note, !linked && 'new'].filter(Boolean).map((x) => `, ${x}`)}</span></>}</li>;
              })}
            </ul>
          </details>
        )}
        <Field label="Steps, one per line"><textarea className="field" rows={8} value={f.steps} onChange={(e) => set({ steps: e.target.value })} /></Field>
        <Field label="Tags" hint="Separated by commas"><input className="field" maxLength={400} placeholder="quick, vegetarian" value={f.tags} onChange={(e) => set({ tags: e.target.value })} /></Field>
        <Field label="Notes"><textarea className="field" rows={2} maxLength={5000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        <button className="btn">{old ? 'Save' : 'Add recipe'}</button>
        {old && (
          <button type="button" className="min-h-11 text-amber" onClick={() => {
            if (confirm(`Remove "${old.title}"? You keep the XP you earned.`)) { log([], `${old.title} removed`, [saveRecipe(removed(old))]); close(); }
          }}>Remove recipe</button>
        )}
      </form>
    </Sheet>
  );
}
