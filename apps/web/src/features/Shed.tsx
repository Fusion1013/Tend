import { useEffect, useState, type FormEvent } from 'react';
import { FLOWERS, MAX_FREEZES, PRICES, keyId, type Flower, type Quest } from '@tend/core';
import type { TendEvent, Treat } from '@tend/schema';
import { changed, newEvent, newRow, removed, saveReward, write } from '../db/db.ts';
import { useApp } from '../home.ts';
import { Field, Sheet } from '../ui.tsx';

const GARDEN = keyId('garden');
export const REWARDS_LEVEL = 5;
export const QUICK_CLEAN_LEVEL = 3;
export const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

const PETALS: Record<Flower, [petal: string, count: number, length: number]> = {
  tulip: ['var(--petal0)', 3, 6], daisy: ['var(--petal3)', 9, 5.5], lavender: ['var(--petal2)', 0, 0], sunflower: ['var(--petal1)', 12, 6],
  poppy: ['var(--petal0)', 5, 5], bluebell: ['var(--petal4)', 5, 4.5],
};
export function FlowerIcon({ flower, stage, className = 'h-10' }: { flower: Flower; stage: number; className?: string }) {
  const [fill, count, length] = PETALS[flower];
  const top = [30, 22, 14, 12][stage]!;
  return (
    <svg viewBox="0 0 24 40" className={className} aria-hidden>
      <path d={`M12 38V${top}`} stroke="var(--stem)" strokeWidth="1.8" strokeLinecap="round" />
      <path fill="var(--stem)" d={stage === 0 ? 'M12 31q-6-1-6-6 6 0 6 6m0 0q6-1 6-6-6 0-6 6' : 'M12 34q-7-1-8-7 8 0 8 7m0-3q7-1 8-7-8 0-8 7'} />
      {stage === 2 && <ellipse cx="12" cy="12" rx="3" ry="4.5" fill={fill} />}
      {stage === 3 && Array.from({ length: count }, (_, i) => (
        <ellipse key={i} cx="12" cy={10 - length * 0.75} rx={count > 8 ? 1.6 : 2.6} ry={length * 0.65} fill={fill} transform={`rotate(${(i * 360) / count} 12 10)`} />
      ))}
      {stage === 3 && flower === 'lavender' && [3, 7, 11, 15].flatMap((y, i) => [-1, 1].map((side) => (
        <ellipse key={`${y}${side}`} cx={12 + side * (1 + i * 0.4)} cy={y} rx="2" ry="2.4" fill={fill} />
      )))}
      {stage === 3 && flower !== 'lavender' && <circle cx="12" cy="10" r="2.4" fill={flower === 'sunflower' ? 'var(--soil)' : 'var(--glass)'} />}
    </svg>
  );
}

function QuestRow({ quest }: { quest: Quest & { done: boolean } }) {
  return (
    <li className="flex min-h-11 items-center gap-3">
      <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-full border-2 border-leaf ${quest.done ? 'bg-leaf' : ''}`}>
        {quest.done && <svg viewBox="0 0 16 16" className="size-3.5 fill-none stroke-onleaf stroke-2"><path d="m3 8.5 3.2 3L13 4.8" /></svg>}
      </span>
      <span className={`min-w-0 flex-1 ${quest.done ? 'text-soft' : ''}`}>{quest.title}{quest.done && <span className="sr-only">, done</span>}</span>
      {quest.target > 1 && !quest.done && <span className="text-sm text-soft tabular-nums">{quest.progress} of {quest.target}</span>}
    </li>
  );
}
/** Small goals for the day. All of them give a seed, none of them is a duty. */
export function Quests() {
  const { home: { game } } = useApp();
  if (game.quests.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 font-semibold">Today's quests</h2>
      <div className="card px-4 py-2">
        <ul>{game.quests.map((q) => <QuestRow key={q.key} quest={q} />)}</ul>
        <p className="border-t border-line py-2 text-sm text-soft">{game.bonus.done ? 'All done. You earned a seed and 10 acorns.' : 'Finish all for a seed and 10 acorns.'}</p>
        <ul className="border-t border-line" aria-label="This week"><QuestRow quest={{ ...game.weekly, title: `This week: ${game.weekly.title.toLowerCase()}` }} /></ul>
      </div>
    </section>
  );
}

const SEEN = 'tend.seen';
type Seen = { level: number; at: number };
/** What was reached since the last visit. It waits for the next time the app opens, so it never interrupts. */
export function News() {
  const { home: { game, at }, open } = useApp();
  const [opened, setOpened] = useState(() => ({ at, level: game.level.level }));
  const [seen, setSeen] = useState<Seen>(() => JSON.parse(localStorage.getItem(SEEN) ?? 'null') ?? opened);
  const save = (s: Seen) => { localStorage.setItem(SEEN, JSON.stringify(s)); setSeen(s); };
  useEffect(() => { if (!localStorage.getItem(SEEN)) save(seen); }, []);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const change = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  useEffect(() => { if (!visible) setOpened({ at, level: game.level.level }); }, [visible]);

  const unlocked = game.achievements.filter((a) => a.unlockedAt !== null && a.unlockedAt > seen.at && a.unlockedAt <= opened.at);
  const newLevel = opened.level > seen.level && game.level.level >= opened.level ? opened.level : null;
  if (unlocked.length === 0 && newLevel === null) return null;
  const feature = [[QUICK_CLEAN_LEVEL, 'Quick clean is new, under Home.'], [REWARDS_LEVEL, 'You can now buy your own rewards in the garden shed.']]
    .find(([level]) => newLevel !== null && seen.level < Number(level) && newLevel >= Number(level))?.[1];
  return (
    <section aria-label="Since last time" className="card grid gap-2 p-4">
      {newLevel !== null && <p><strong className="font-semibold">You reached level {newLevel}.</strong> {feature}</p>}
      {unlocked.map((a) => <p key={a.id}><strong className="font-semibold">{a.title}.</strong> {a.text}.</p>)}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-quiet" onClick={() => save({ level: Math.max(seen.level, opened.level), at: opened.at })}>Nice</button>
        <button className="btn-quiet" onClick={() => open({ kind: 'shed' })}>Garden shed</button>
      </div>
    </section>
  );
}

/** Acorns, seeds, rewards and achievements. */
export function ShedSheet() {
  const { home, close, log } = useApp();
  const { game } = home;
  /** Closes the sheet, which would cover the Undo button */
  const act = (e: TendEvent, text: string) => { log([e], text); close(); };
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('100');
  const event = (type: TendEvent['type'], payload: TendEvent['payload']) => newEvent(GARDEN, type, payload, undefined, 'garden');
  const buy = (item: 'freeze' | 'seed', text: string) => act(event('bought', { item, price: PRICES[item] }), text);
  const redeem = (r: Treat) => act(newEvent(r.id, 'redeemed', { title: r.title, price: r.price }, undefined, 'reward'), `Enjoy: ${r.title}`);
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    void write(saveReward({ ...newRow(), title: title.trim(), price: Number(price) }));
    setTitle('');
    setAdding(false);
  };
  const { current, best, freezes } = game.streak;
  const done = game.achievements.filter((a) => a.unlockedAt !== null);
  const open = game.achievements.filter((a) => a.unlockedAt === null && !a.hidden).sort((a, b) => b.progress / b.target - a.progress / a.target);
  const hidden = game.achievements.filter((a) => a.unlockedAt === null && a.hidden).length;

  return (
    <Sheet title="Garden shed" onClose={close}>
      <dl className="grid grid-cols-3 gap-2 text-center">
        {[['Acorns', game.coins], ['Seeds', game.seeds], ['Day streak', current]].map(([label, value]) => (
          <div key={label} className="card flex flex-col-reverse p-3"><dt className="text-sm text-soft">{label}</dt><dd className="text-xl font-semibold tabular-nums">{value}</dd></div>
        ))}
      </dl>
      <p className="text-sm text-soft">
        A day counts when you do one thing, or when nothing is due. {freezes === 0 ? 'Every 7 days you earn a freeze, which covers a missed day.' : `You have ${plural(freezes, 'freeze')}. It covers a missed day by itself.`}
        {best > current && ` Your best streak is ${plural(best, 'day')}.`}{game.weeks > 1 && ` ${game.weeks} good weeks in a row.`}
      </p>

      <section className="grid gap-2">
        <h3 className="font-semibold">Plant a seed</h3>
        {game.seeds > 0 ? (
          <div className="grid grid-cols-3 gap-2">
            {FLOWERS.map((f) => (
              <button key={f} aria-label={`Plant a ${f}`} className="btn-quiet grid justify-items-center gap-1 capitalize" onClick={() => act(event('planted', { flower: f }), `Planted a ${f}`)}>
                <FlowerIcon flower={f} stage={3} />{f}
              </button>
            ))}
          </div>
        ) : <p className="text-soft">Finish all quests of a day to earn a seed.</p>}
        <p className="text-sm text-soft">Flowers grow a little every day you do something, and they never wither.</p>
      </section>

      <section className="grid gap-2">
        <h3 className="font-semibold">Spend acorns</h3>
        <ul className="card divide-y divide-line">
          <Offer title="A seed" price={PRICES.seed} coins={game.coins} onBuy={() => buy('seed', 'Bought a seed')} />
          <Offer title="A streak freeze" note={freezes >= MAX_FREEZES ? 'You have as many as you can store' : undefined} price={PRICES.freeze} coins={game.coins}
            disabled={freezes >= MAX_FREEZES} onBuy={() => buy('freeze', 'Bought a freeze. It works from tomorrow')} />
          {game.level.level >= REWARDS_LEVEL && home.treats.map((r) => (
            <Offer key={r.id} title={r.title} price={r.price} coins={game.coins} onBuy={() => redeem(r)}
              onRemove={() => { if (confirm(`Remove "${r.title}"?`)) void write(saveReward(removed(r))); }}
              onPrice={(p) => void write(saveReward(changed(r, { price: p })))} />
          ))}
        </ul>
        {game.level.level < REWARDS_LEVEL ? <p className="text-sm text-soft">From level {REWARDS_LEVEL} you can add your own rewards, like "Movie night".</p>
          : adding ? (
            <form className="grid grid-cols-[1fr_6rem] gap-2" onSubmit={add}>
              <Field label="Reward"><input className="field" required autoFocus maxLength={100} placeholder="Movie night" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Acorns"><input className="field" type="number" inputMode="numeric" min={1} max={100000} required value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
              <button className="btn col-span-2">Add reward</button>
            </form>
          ) : <button className="btn-quiet" onClick={() => setAdding(true)}>Add your own reward</button>}
      </section>

      <section className="grid gap-2">
        <h3 className="font-semibold">Achievements <span className="font-normal text-soft">{done.length} of {game.achievements.length}</span></h3>
        <ul className="card divide-y divide-line px-4">
          {[...done, ...open].map((a) => (
            <li key={a.id} className="flex min-h-14 items-center gap-3 py-2">
              <span aria-hidden className={`size-3 shrink-0 rounded-full border-2 border-leaf ${a.unlockedAt ? 'bg-leaf' : ''}`} />
              <span className="min-w-0 flex-1"><span className="block">{a.title}</span><span className="block text-sm text-soft">{a.text}</span></span>
              <span className="shrink-0 text-sm text-soft tabular-nums">{a.unlockedAt ? 'Done' : `${a.progress} of ${a.target}`}</span>
            </li>
          ))}
        </ul>
        {hidden > 0 && <p className="text-sm text-soft">And {hidden} hidden {hidden === 1 ? 'one' : 'ones'}.</p>}
      </section>
    </Sheet>
  );
}

function Offer({ title, note, price, coins, disabled = false, onBuy, onRemove, onPrice }: {
  title: string; note?: string; price: number; coins: number; disabled?: boolean; onBuy: () => void; onRemove?: () => void; onPrice?: (p: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(price));
  return (
    <li className="px-4 py-2">
      <div className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1"><span className="block truncate">{title}</span>
          <span className="block text-sm text-soft">{note ?? (coins < price ? `${price} acorns, ${price - coins} to go` : `${price} acorns`)}</span></span>
        {onRemove && <button className="min-h-11 px-2 text-sm text-soft" aria-label={`Change ${title}`} aria-expanded={editing} onClick={() => setEditing(!editing)}>Change</button>}
        <button className="btn-quiet shrink-0" aria-label={`Get ${title}`} disabled={disabled || coins < price} onClick={onBuy}>Get</button>
      </div>
      {editing && (
        <form className="flex items-end gap-2 pb-2" onSubmit={(e) => { e.preventDefault(); onPrice?.(Number(value)); setEditing(false); }}>
          <div className="flex-1"><Field label="Acorns"><input className="field" type="number" min={1} max={100000} required value={value} onChange={(e) => setValue(e.target.value)} /></Field></div>
          <button type="button" className="min-h-11 px-2 text-amber" onClick={onRemove}>Remove</button>
          <button className="btn-quiet">Save</button>
        </form>
      )}
    </li>
  );
}
