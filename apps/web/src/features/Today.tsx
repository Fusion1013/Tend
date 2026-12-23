import { useState } from 'react';
import { DAY, addDays, isWatering, pickupsLeft, startOfDay, titleFor } from '@tend/core';
import { newEvent } from '../db/db.ts';
import { useApp, type Task } from '../home.ts';
import { Garden } from './Garden.tsx';
import { rankRecipes, shoppingList } from '../food.ts';
import { loadsOf } from '../laundry.ts';
import { LoadRow, useTimerRefresh } from './Laundry.tsx';
import { News, Quests, plural } from './Shed.tsx';
import { TaskList, pickupText } from './TaskRow.tsx';

export function Today() {
  const { home, open, log, showFood } = useApp();
  const [showNext, setShowNext] = useState(false);
  const { tasks, game } = home;
  const { level } = game;
  const loads = loadsOf(home).filter((x) => ['washing', 'wet', 'dry'].includes(x.phase));
  useTimerRefresh();

  const due = tasks.filter((x) => x.s.isDue);
  const bins = due.filter((x) => x.s.pickup);
  const water = due.filter((x) => isWatering(x.t.kind));
  const chores = due.filter((x) => !bins.includes(x) && !water.includes(x));
  const weekEnd = addDays(startOfDay(home.at), 8);
  const next = tasks.filter((x) => !x.s.isDue && x.s.nextDueAt !== null && x.s.nextDueAt < weekEnd);
  const lowBins = tasks.filter((x) => x.t.scheduleType === 'calendar' && pickupsLeft(x.t, home.at) <= 2);
  const toBuy = shoppingList(home).filter((x) => !x.checked).length;
  const [idea] = rankRecipes(home).filter((r) => r.share >= 0.75 && (r.last === null || home.at - r.last > 7 * DAY));
  const names = (list: Task[]) => new Intl.ListFormat('en').format(list.map((x) => x.plant?.name ?? x.title));

  return (
    <main className="grid gap-5">
      <h1 className="sr-only">Today</h1>
      <Garden />
      <section aria-label="Progress" className="grid gap-2 px-1">
        <div className="flex items-baseline justify-between">
          <span>{home.health === null ? 'Nothing planted yet' : <><strong className="text-xl font-semibold">{Math.round(home.health * 100)}%</strong> garden</>}</span>
          <span className="text-soft">{titleFor(level.level)}, level {level.level}</span>
        </div>
        <div role="progressbar" aria-label="Progress to next level" aria-valuenow={level.into} aria-valuemin={0} aria-valuemax={level.needed}
          className="h-2 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-leaf transition-[width] duration-300" style={{ width: `${(level.into / level.needed) * 100}%` }} />
        </div>
        <button className="-my-2 flex min-h-11 items-center justify-between gap-3 text-left text-sm text-soft" aria-label="Open the garden shed" onClick={() => open({ kind: 'shed' })}>
          <span>{game.streak.current > 0 ? `${game.streak.current}-day streak` : `${level.needed - level.into} XP to level ${level.level + 1}`}</span>
          <span>{plural(game.coins, 'acorn')}{game.seeds > 0 && `, ${plural(game.seeds, 'seed')}`}<span aria-hidden> ›</span></span>
        </button>
      </section>
      <News />

      {[...Map.groupBy(bins, (x) => x.s.pickup!)].map(([day, list]) => (
        <section key={day}>
          <h2 className="mb-2 font-semibold">{pickupText(day, home.at) === 'today' ? 'Bins, collected today' : 'Tonight'}</h2>
          <div className="card flex items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div>Put out {names(list)}</div>
              <div className="text-sm text-soft">Collected {pickupText(day, home.at)}</div>
            </div>
            <button className="btn shrink-0" onClick={() => log(list.map((x) => newEvent(x.t.id, 'completed')), 'Bins are out')}>Bins are out</button>
          </div>
        </section>
      ))}

      <section>
        <h2 className="mb-2 font-semibold">Due</h2>
        <div className="grid gap-3">
          {water.length > 0 && (
            <div className="card flex items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div>{water.length === 1 ? '1 plant is' : `${water.length} plants are`} thirsty</div>
                <div className="truncate text-sm text-soft">{names(water)}</div>
              </div>
              <button className="btn shrink-0" onClick={() => open({ kind: 'round' })}>Water</button>
            </div>
          )}
          {chores.length > 0 && <TaskList tasks={chores} />}
          {water.length + chores.length === 0 && <p className="text-soft">Nothing needs you right now.</p>}
        </div>
      </section>

      {loads.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Laundry</h2>
          <ul className="card divide-y divide-line">{loads.map((x) => <LoadRow key={x.l.id} load={x} />)}</ul>
        </section>
      )}
      <Quests />
      {lowBins.length > 0 && (
        <button className="btn-quiet text-left" onClick={() => open({ kind: 'bins' })}>
          Add pickup dates for {names(lowBins)}
        </button>
      )}
      {(toBuy > 0 || idea) && (
        <section className="card divide-y divide-line overflow-hidden">
          {toBuy > 0 && (
            <button className="block min-h-14 w-full px-4 py-2 text-left" onClick={() => showFood('shopping')}>
              Shopping list<span className="block text-sm text-soft">{toBuy} {toBuy === 1 ? 'thing' : 'things'} to buy</span>
            </button>
          )}
          {idea && (
            <button className="block min-h-14 w-full px-4 py-2 text-left" onClick={() => open({ kind: 'recipe', id: idea.recipe.id })}>
              Dinner idea: {idea.recipe.title}<span className="block text-sm text-soft">{idea.text}</span>
            </button>
          )}
        </section>
      )}
      {next.length > 0 && (
        <section>
          <button className="mb-2 min-h-11 font-semibold" aria-expanded={showNext} onClick={() => setShowNext(!showNext)}>
            Coming up this week ({next.length}) <span aria-hidden className="text-soft">{showNext ? '−' : '+'}</span>
          </button>
          {showNext && <TaskList tasks={next} />}
        </section>
      )}
    </main>
  );
}
