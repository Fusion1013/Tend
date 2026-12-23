import type { LaundryLoad, Plant, Recipe, Room, TendEvent, Trackable } from '@tend/schema';
import { addDays, dayKey, startOfDay } from './dates.ts';
import { isWatering, statusOf, taskTitle } from './schedule.ts';

export type QuestWorld = {
  rooms: readonly Room[]; plants: readonly Plant[]; trackables: readonly Trackable[]; recipes: readonly Pick<Recipe, 'id' | 'createdAt'>[];
  loads: readonly LaundryLoad[];
  /** Things in the pantry with a known level */
  pantry: readonly { createdAt: number }[];
  /** Without undone events, oldest first */
  events: readonly TendEvent[]; bySubject: ReadonlyMap<string, TendEvent[]>;
};
export type Quest = { key: string; title: string; progress: number; target: number; coins: number; seeds: number };
type Candidate = { id: string; title: string; target: number; count: (events: TendEvent[]) => number };

/** Small, stable pseudo-random numbers: the same day gives the same quests on every device. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}
const shuffled = <T extends { id: string }>(list: T[], seed: string) => [...list].sort((a, b) => hash(seed + a.id) - hash(seed + b.id));
const distinct = (events: TendEvent[], ids?: ReadonlySet<string>) =>
  new Set(events.filter((e) => !ids || ids.has(e.subjectId)).map((e) => e.subjectId)).size;
const ofType = (type: TendEvent['type']) => (events: TendEvent[]) => events.filter((e) => e.type === type).length;
const many = (n: number, one: string, more: string) => (n === 1 ? one : more.replace('#', String(n)));

/**
 * Three small goals for the day `now` is in. They are chosen from how things stood when the day began,
 * so finishing something never swaps the quests around.
 */
export function dailyQuests(w: QuestWorld, now: number): Quest[] {
  const start = startOfDay(now);
  const end = addDays(start, 1);
  const seed = dayKey(start);
  const before = <T extends { createdAt: number }>(list: readonly T[]) => list.filter((x) => x.createdAt < start);
  const plants = new Map(w.plants.map((p) => [p.id, p]));
  const tasks = before(w.trackables).filter((t) => t.deletedAt === null && !t.archived && (t.plantId === null || plants.has(t.plantId)))
    .map((t) => ({ t, title: taskTitle(t, plants.get(t.plantId ?? '')), s: statusOf(t, w.bySubject.get(t.id) ?? [], start) }));
  const due = tasks.filter((x) => x.s.isDue);
  const ids = (list: typeof tasks) => new Set(list.map((x) => x.t.id));
  const completed = (set: ReadonlySet<string>) => (events: TendEvent[]) => distinct(events.filter((e) => e.type === 'completed'), set);

  const home: Candidate[] = [];
  const water = due.filter((x) => isWatering(x.t.kind));
  const bins = due.filter((x) => x.t.kind === 'trash');
  const chores = due.filter((x) => x.t.kind === 'chore');
  if (water.length > 0) home.push({ id: 'water', title: many(water.length, 'Water your thirsty plant', 'Water all # thirsty plants'), target: water.length, count: completed(ids(water)) });
  if (bins.length > 0) home.push({ id: 'bins', title: 'Put the bins out', target: bins.length, count: completed(ids(bins)) });
  const room = shuffled([...w.rooms], seed).find((r) => chores.filter((x) => x.t.roomId === r.id).length >= 2);
  if (room) home.push({ id: `room-${room.id}`, title: `Do 2 chores in the ${room.name.toLowerCase()}`, target: 2, count: completed(ids(tasks.filter((x) => x.t.roomId === room.id))) });
  else if (chores.length > 0) {
    const n = Math.min(3, chores.length);
    home.push({ id: 'chores', title: n === 1 ? `Take care of: ${chores[0]!.title}` : `Finish ${n} chores`, target: n, count: completed(n === 1 ? ids(chores) : ids(tasks.filter((x) => x.t.kind === 'chore'))) });
  }
  const neglected = chores.filter((x) => (x.s.freshness ?? 1) < 0.25 && x.t.roomId !== room?.id).sort((a, b) => a.s.freshness! - b.s.freshness!)[0];
  if (neglected && chores.length > 1) home.push({ id: `rescue-${neglected.t.id}`, title: `Rescue: ${neglected.title}`, target: 1, count: completed(new Set([neglected.t.id])) });
  if (before(w.loads).some((l) => l.deletedAt === null && (l.doneAt === null || l.doneAt >= start))) home.push({ id: 'laundry', title: 'Put a load of laundry away', target: 1, count: ofType('load_done') });

  const extra: Candidate[] = [];
  const recipes = before(w.recipes).length;
  const swept = w.events.some((e) => e.type === 'swept' && e.occurredAt < start && e.occurredAt >= addDays(start, -6));
  if (recipes > 0) extra.push({ id: 'cook', title: 'Cook one of your recipes', target: 1, count: ofType('cooked') });
  if (before(w.pantry).length >= 4 && !swept) extra.push({ id: 'sweep', title: 'Do a quick pantry check', target: 1, count: ofType('swept') });
  if (recipes < 10) extra.push({ id: 'recipe', title: 'Add a recipe', target: 1, count: (l) => l.filter((e) => e.type === 'created' && e.subjectType === 'recipe').length });
  if (before(w.plants).length === 0) extra.push({ id: 'plant', title: 'Add a plant', target: 1, count: (l) => l.filter((e) => e.type === 'created' && e.subjectType === 'plant').length });
  const soon = tasks.filter((x) => !x.s.isDue && x.t.kind === 'chore' && x.s.nextDueAt !== null && x.s.nextDueAt < addDays(start, 3))[0];
  if (soon) extra.push({ id: `ahead-${soon.t.id}`, title: `Get ahead: ${soon.title}`, target: 1, count: completed(new Set([soon.t.id])) });

  const [first, second] = [shuffled(home, seed), shuffled(extra, seed)];
  const chosen = [...first.slice(0, 2), ...second.slice(0, 1), ...first.slice(2), ...second.slice(1)].slice(0, 3);
  const today = w.events.filter((e) => e.occurredAt >= start && e.occurredAt < end);
  return chosen.map((c) => ({ key: `day:${seed}:${c.id}`, title: c.title, target: c.target, progress: Math.min(c.target, c.count(today)), coins: 5, seeds: 0 }));
}
/** The extra for finishing all quests of the day. */
export const dayBonus = (now: number, quests: readonly Quest[]): Quest => ({
  key: `day:${dayKey(now)}:all`, title: 'All quests of the day', target: Math.max(1, quests.length),
  progress: quests.filter((q) => q.progress >= q.target).length, coins: 10, seeds: 1,
});

export const startOfWeek = (now: number): number => addDays(startOfDay(now), -((new Date(now).getDay() + 6) % 7));
/** One bigger goal from Monday to Sunday. */
export function weeklyQuest(w: QuestWorld, now: number): Quest {
  const start = startOfWeek(now);
  const seed = dayKey(start);
  const options: Candidate[] = [
    { id: 'days', title: 'Look after your home on 5 days', target: 5, count: (l) => new Set(l.filter(isAction).map((e) => dayKey(e.occurredAt))).size },
  ];
  if (w.recipes.filter((r) => r.createdAt < start).length >= 3) {
    options.push({ id: 'cook', title: 'Cook 3 different recipes', target: 3, count: (l) => distinct(l.filter((e) => e.type === 'cooked')) });
  }
  if (w.trackables.filter((t) => t.deletedAt === null && t.createdAt < start && t.kind === 'chore').length >= 8) {
    options.push({ id: 'chores', title: 'Finish 10 chores', target: 10, count: (l) => { const chores = new Set(w.trackables.filter((t) => t.kind === 'chore').map((t) => t.id)); return l.filter((e) => e.type === 'completed' && chores.has(e.subjectId)).length; } });
  }
  if (w.loads.filter((l) => l.doneAt !== null && l.doneAt < start && l.doneAt >= addDays(start, -28)).length >= 4) {
    options.push({ id: 'laundry', title: 'Finish 3 loads without a forgotten wash', target: 3, count: (l) => l.filter((e) => e.type === 'load_done' && e.payload.full === true).length });
  }
  const c = shuffled(options, seed)[0]!;
  const week = w.events.filter((e) => e.occurredAt >= start && e.occurredAt < addDays(start, 7));
  return { key: `week:${seed}:${c.id}`, title: c.title, target: c.target, progress: Math.min(c.target, c.count(week)), coins: 30, seeds: 1 };
}

const ACTIONS = new Set<TendEvent['type']>(['completed', 'cooked', 'shopped', 'swept', 'created', 'load_started', 'load_moved', 'load_done', 'powered']);
/** Something you did yourself. Rewards, purchases, skips and snoozes don't count. */
export const isAction = (e: TendEvent): boolean => ACTIONS.has(e.type);
