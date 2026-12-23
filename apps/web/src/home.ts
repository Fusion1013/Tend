import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { activeEvents, averageFreshness, play, statusOf, taskTitle, type Game, type TrackableStatus } from '@tend/core';
import type { Ingredient, LaundryLoad, LaundryType, Plant, Recipe, Room, ShoppingItem, TendEvent, Trackable, Treat, Op } from '@tend/schema';
import { db, now } from './db/db.ts';

export type Task = { t: Trackable; s: TrackableStatus; title: string; plant: Plant | undefined; room: Room | undefined };
export type Home = {
  at: number;
  rooms: Room[];
  plants: Plant[];
  tasks: Task[];
  events: TendEvent[];
  ingredients: Ingredient[];
  ingredient: Map<string, Ingredient>;
  recipes: Recipe[];
  items: ShoppingItem[];
  /** Times cooked and last time, per recipe */
  cooked: Map<string, { count: number; last: number }>;
  health: number | null;
  laundryTypes: LaundryType[];
  /** Oldest first, finished ones included */
  loads: LaundryLoad[];
  treats: Treat[];
  game: Game;
  xpOf: (eventIds: string[]) => number;
};

const byTitle = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Everything the screens show, calculated once per change. */
export function useHomeData(): { home: Home | undefined; refresh: () => void } {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setTick((n) => n + 1);
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);

  const home = useLiveQuery(async () => {
    const [allRooms, allPlants, all, log, foods, allRecipes, allItems, types, loads, treats] = await Promise.all([
      db.room.toArray(), db.plant.toArray(), db.trackable.toArray(), db.event.toArray(),
      db.ingredient.toArray(), db.recipe.toArray(), db.shoppingItem.toArray(),
      db.laundryType.toArray(), db.laundryLoad.toArray(), db.reward.toArray(),
    ]);
    const at = now();
    const rooms = allRooms.filter((r) => r.deletedAt === null).sort((a, b) => a.sort - b.sort || byTitle(a, b));
    const plants = allPlants.filter((p) => p.deletedAt === null).sort(byTitle);
    const events = activeEvents(log);
    const bySubject = Map.groupBy(events, (e) => e.subjectId);
    const tasks: Task[] = [];
    for (const t of all) {
      const plant = plants.find((p) => p.id === t.plantId);
      if (t.deletedAt !== null || t.archived || (t.plantId !== null && !plant)) continue;
      const roomId = plant ? plant.roomId : t.roomId;
      tasks.push({
        t, plant, room: rooms.find((r) => r.id === roomId), title: taskTitle(t, plant),
        s: statusOf(t, bySubject.get(t.id) ?? [], at),
      });
    }
    tasks.sort((a, b) => (a.s.nextDueAt ?? Infinity) - (b.s.nextDueAt ?? Infinity) || a.title.localeCompare(b.title));
    const live = <T extends { deletedAt: number | null }>(list: T[]) => list.filter((x) => x.deletedAt === null);
    const ingredients = live(foods).sort(byTitle);
    const cooked: Home['cooked'] = new Map();
    for (const e of events) if (e.type === 'cooked') cooked.set(e.subjectId, { count: (cooked.get(e.subjectId)?.count ?? 0) + 1, last: e.occurredAt });
    const recipes = live(allRecipes).sort((a, b) => a.title.localeCompare(b.title));
    const byAge = <T extends { createdAt: number; id: string }>(list: T[]) => list.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    const liveLoads = byAge(live(loads));
    // Removed items are included, so they keep their earned XP
    const game = play({ rooms, plants, trackables: all, recipes, loads: liveLoads, pantry: ingredients.filter((i) => i.stock !== null), events, bySubject }, at);
    return {
      laundryTypes: live(types).sort(byTitle), loads: liveLoads, treats: byAge(live(treats)), game,
      at, rooms, plants, tasks, events, ingredients, cooked,
      ingredient: new Map(ingredients.map((i) => [i.id, i])),
      recipes,
      items: live(allItems).sort((a, b) => a.createdAt - b.createdAt),
      health: healthOf(tasks),
      xpOf: (ids: string[]) => ids.reduce((sum, id) => sum + (game.ledger.get(id)?.xp ?? 0), 0),
    };
  }, [tick]);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return { home, refresh };
}

export const healthOf = (tasks: Task[]) =>
  averageFreshness(tasks.map((x) => ({ effort: x.t.effort, freshness: x.s.freshness })));

export type SheetState =
  | { kind: 'task'; id: string; /** Opened by scanning a code */ scanned?: boolean }
  | { kind: 'chore'; id: string | null; roomId: string | null }
  | { kind: 'plant'; id: string | null }
  | { kind: 'room'; id: string | null }
  | { kind: 'bins' }
  | { kind: 'round' }
  | { kind: 'recipe'; id: string }
  | { kind: 'recipeEdit'; id: string | null }
  | { kind: 'cook'; id: string; servings: number }
  | { kind: 'cooked'; id: string }
  | { kind: 'ingredient'; id: string }
  | { kind: 'sweep' }
  | { kind: 'laundry' }
  | { kind: 'shed' }
  | { kind: 'quick' }
  | { kind: 'labels'; id: string | null };
export type FoodTab = 'recipes' | 'shopping' | 'pantry';

export type AppContext = {
  home: Home;
  open: (s: SheetState) => void;
  close: () => void;
  /** Recalculates everything for the current time */
  refresh: () => void;
  showRoom: (id: string | null) => void;
  showFood: (tab: FoodTab) => void;
  /** Saves events and changes, and offers to undo them. */
  log: (events: TendEvent[], text: string, ops?: Op[]) => void;
};
export const Context = createContext<AppContext | null>(null);
export const useApp = () => useContext(Context)!;
