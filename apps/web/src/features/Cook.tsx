import { useEffect, useRef, useState } from 'react';
import { coverage, stepTimers, uuidv7 } from '@tend/core';
import type { Op, StockLevel } from '@tend/schema';
import { api } from '../api.ts';
import { changed, newEvent, now, saveRecipe } from '../db/db.ts';
import { setStock } from '../food.ts';
import { useApp } from '../home.ts';
import { Check, Sheet, useWakeLock } from '../ui.tsx';
import { StockPicker } from './Pantry.tsx';
import { lineText } from './Recipes.tsx';

type Timer = { id: string; label: string; step: number; endsAt: number; rung: boolean };
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return `${h > 0 ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(sec).padStart(2, '0')}`;
};
/** The server rings the phone if the app can't. Offline, only the sound in the app works. */
const cancelPush = (id: string) => void api(`/timers/${id}/cancel`, {}).catch(() => {});
/** Three soft tones. */
function chime(audio: AudioContext) {
  void audio.resume().catch(() => {});
  for (let i = 0; i < 3; i++) {
    const at = audio.currentTime + i * 0.6;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = 660;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.3, at + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    tone.connect(gain).connect(audio.destination);
    tone.start(at);
    tone.stop(at + 0.55);
  }
}

/** One step per screen. Step 0 is getting the ingredients out. */
export function CookMode({ id, servings }: { id: string; servings: number }) {
  const { home, open, close } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const [n, setN] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [timers, setTimers] = useState<Timer[]>([]);
  const [time, setTime] = useState(Date.now);
  useWakeLock();
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  useEffect(() => () => { void audio.current?.close(); }, []);
  const active = useRef(timers);
  active.current = timers;
  useEffect(() => () => { for (const t of active.current) if (!t.rung) cancelPush(t.id); }, []);
  const running = timers.some((t) => !t.rung);
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => {
      const at = Date.now();
      setTime(at);
      for (const t of active.current) if (!t.rung && t.endsAt <= at) cancelPush(t.id);
      setTimers((list) => (list.some((t) => !t.rung && t.endsAt <= at) ? list.map((t) => (t.endsAt <= at ? { ...t, rung: true } : t)) : list));
    }, 250);
    return () => clearInterval(tick);
  }, [running]);
  const rung = timers.filter((t) => t.rung).length;
  useEffect(() => {
    if (rung === 0) return;
    if (audio.current) chime(audio.current);
    navigator.vibrate?.([300, 150, 300]);
  }, [rung]);

  const recipe = home.recipes.find((r) => r.id === id);
  if (!recipe) return null;
  const scale = servings / recipe.servings;
  const step = recipe.steps[n - 1];
  const last = n === recipe.steps.length;
  const mayLeave = () => !running || confirm('A timer is still running. Stop cooking?');
  const start = (seconds: number, label: string) => {
    audio.current ??= new AudioContext(); // needs a tap, so it is made here
    const at = Date.now();
    setTime(at);
    const t: Timer = { id: uuidv7(at), label, step: n, endsAt: at + seconds * 1000, rung: false };
    setTimers([...timers, t]);
    void api('/timers', { id: t.id, title: `${label} is up`, message: recipe.title.slice(0, 200), endsAt: now() + seconds * 1000 }).catch(() => {});
  };
  return (
    <dialog ref={ref} aria-label={`Cooking ${recipe.title}`} onClose={close}
      onCancel={(e) => { if (!mayLeave()) e.preventDefault(); }}
      className="m-0 h-dvh max-h-none w-full max-w-none bg-bg text-ink">
      <div className="mx-auto flex h-full max-w-2xl flex-col gap-4 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-soft">{recipe.title}{n > 0 && `, step ${n} of ${recipe.steps.length}`}</span>
          <button className="min-h-11 shrink-0 px-2 text-soft" onClick={() => { if (mayLeave()) ref.current?.close(); }}>Close</button>
        </div>
        {timers.length > 0 && (
          <ul aria-label="Timers" className="flex flex-wrap gap-2">
            {timers.map((t) => (
              <li key={t.id} className={`flex items-center gap-2 rounded-xl border pl-3 ${t.rung ? 'border-amber bg-amber text-onleaf' : 'border-line bg-card'}`}>
                <span className="tabular-nums">{t.rung ? `${t.label} is up` : clock(t.endsAt - time)}{t.step !== n && <span className="text-sm">, step {t.step}</span>}</span>
                <button aria-label={`Remove timer ${t.label}`} className="size-11" onClick={() => { cancelPush(t.id); setTimers(timers.filter((x) => x.id !== t.id)); }}>×</button>
              </li>
            ))}
          </ul>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {n === 0 ? (
            <>
              <h2 className="mb-3 text-2xl font-semibold">Get everything out</h2>
              {recipe.ingredients.map((i, k) => (i.ingredientId === null ? <p key={k} className="mt-3 font-medium">{i.raw}</p> : (
                <Check key={k} label={<span className="text-lg">{lineText(i, scale)}</span>} checked={ticked.has(k)}
                  onChange={(v) => { const next = new Set(ticked); if (v) next.add(k); else next.delete(k); setTicked(next); }} />
              )))}
            </>
          ) : (
            <>
              <p aria-live="polite" className="text-2xl leading-relaxed">{step}</p>
              <div className="mt-6 flex flex-wrap gap-2">
                {stepTimers(step ?? '').map((t) => <button key={t.seconds} className="btn-quiet" onClick={() => start(t.seconds, t.label)}>Start {t.label} timer</button>)}
              </div>
            </>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button className="btn-quiet min-h-14" disabled={n === 0} onClick={() => setN(n - 1)}>Back</button>
          {last ? <button className="btn min-h-14" onClick={() => { if (mayLeave()) open({ kind: 'cooked', id }); }}>Finish</button>
            : <button className="btn min-h-14" onClick={() => setN(n + 1)}>{n === 0 ? 'Start' : 'Next'}</button>}
        </div>
      </div>
    </dialog>
  );
}

export function CookedSheet({ id }: { id: string }) {
  const { home, close, log } = useApp();
  const recipe = home.recipes.find((r) => r.id === id);
  const [rating, setRating] = useState<number | null>(null);
  const [levels, setLevels] = useState<Record<string, StockLevel>>({});
  if (!recipe) return null;
  // Salt and oil that were never tracked aren't worth asking about
  const used = [...new Set(recipe.ingredients.flatMap((i) => i.ingredientId ?? []))].flatMap((x) => home.ingredient.get(x) ?? [])
    .filter((i) => !(i.staple && i.stock === null));
  const save = () => {
    const ops: Op[] = used.flatMap((i) => (levels[i.id] && levels[i.id] !== i.stock ? setStock(home, i, levels[i.id]!).ops : []));
    if (rating !== null && rating !== recipe.rating) ops.push(saveRecipe(changed(recipe, { rating })));
    log([newEvent(id, 'cooked', { ...(rating !== null && { rating }), full: coverage(recipe, home.ingredient).share === 1 }, undefined, 'recipe')], `${recipe.title} cooked`, ops);
    close();
  };
  return (
    <Sheet title="Enjoy your meal" onClose={close}>
      <div className="grid gap-1">
        <span>How was it? <span className="text-soft">Optional</span></span>
        <div role="group" aria-label="Rating" className="flex">
          {[1, 2, 3, 4, 5].map((s) => (
            <button key={s} aria-label={`${s} of 5`} aria-pressed={rating === s} onClick={() => setRating(rating === s ? null : s)}
              className={`size-12 text-3xl ${rating !== null && s <= rating ? 'text-amber' : 'text-line'}`}>★</button>
          ))}
        </div>
      </div>
      {used.length > 0 && (
        <section>
          <h3 className="font-semibold">Used up anything?</h3>
          <ul className="divide-y divide-line">
            {used.map((i) => (
              <li key={i.id} className="flex min-h-14 items-center justify-between gap-3">
                <span className="min-w-0 truncate">{i.name}</span>
                <StockPicker name={i.name} value={levels[i.id] ?? i.stock} labels={['Have it', 'Low', 'Used up']} onChange={(l) => setLevels({ ...levels, [i.id]: l })} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <button className="btn" onClick={save}>Save</button>
    </Sheet>
  );
}
