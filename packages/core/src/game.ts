import type { TendEvent, Trackable } from '@tend/schema';
import { addDays, dayDiff, dayKey, parseDay, startOfDay } from './dates.ts';
import { dailyQuests, dayBonus, isAction, startOfWeek, weeklyQuest, type Quest, type QuestWorld } from './quests.ts';
import { averageFreshness, statusOf } from './schedule.ts';
import { levelFor, score, type LedgerEntry } from './scoring.ts';

export const PRICES = { freeze: 60, seed: 30 } as const;
export const MAX_FREEZES = 2;
const LEVEL_COINS = 20;
const ACHIEVEMENT = { coins: 25, seeds: 1 };
export const FLOWERS = ['tulip', 'daisy', 'lavender', 'sunflower', 'poppy', 'bluebell'] as const;
export type Flower = (typeof FLOWERS)[number];

export type Streak = { current: number; best: number; freezes: number; /** Something was done today */ today: boolean };
export type Achievement = { id: string; title: string; text: string; hidden: boolean; progress: number; target: number; unlockedAt: number | null };
export type Planted = { id: string; flower: Flower; /** 0 sprout, 1 leaves, 2 bud, 3 in bloom */ stage: number };
export type Reward = Pick<Quest, 'key' | 'title' | 'coins' | 'seeds'>;
export type Game = {
  ledger: Map<string, LedgerEntry>;
  xp: number; level: ReturnType<typeof levelFor>;
  coins: number; seeds: number;
  streak: Streak; weeks: number;
  quests: (Quest & { done: boolean })[]; bonus: Quest & { done: boolean }; weekly: Quest & { done: boolean };
  achievements: Achievement[];
  flowers: Planted[];
  /** Earned but not written down yet */
  pending: Reward[];
};

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

type DayInfo = { streak: number };
/**
 * A day counts when something was done, or when nothing was due. A freeze covers a missed day.
 * Items edited later are ignored for past days, so changing an interval can't break a streak.
 */
export function streakDays(w: Pick<QuestWorld, 'events' | 'trackables' | 'bySubject'>, now: number): { streak: Streak; byDay: Map<string, DayInfo> } {
  const byDay = new Map<string, DayInfo>();
  const active = new Set<string>();
  const bought = new Map<string, number>();
  let first = Infinity;
  for (const e of w.events) {
    if (e.occurredAt > now) continue;
    if (isAction(e)) {
      active.add(dayKey(e.occurredAt));
      first = Math.min(first, e.occurredAt);
    }
    if (e.type === 'bought' && e.payload.item === 'freeze') bought.set(dayKey(e.occurredAt), (bought.get(dayKey(e.occurredAt)) ?? 0) + 1);
  }
  const streak: Streak = { current: 0, best: 0, freezes: 0, today: active.has(dayKey(now)) };
  if (first === Infinity) return { streak, byDay };
  const scheduled = w.trackables.filter((t) => t.deletedAt === null && !t.archived && t.scheduleType !== 'as_needed');
  const today = startOfDay(now);
  for (let day = startOfDay(first); day <= today; day = addDays(day, 1)) {
    const key = dayKey(day);
    const count = () => {
      streak.current++;
      if (streak.current % 7 === 0) streak.freezes = Math.min(MAX_FREEZES, streak.freezes + 1);
    };
    if (active.has(key)) count();
    else if (day < today) {
      const end = addDays(day, 1) - 1;
      const then = scheduled.filter((t) => t.createdAt <= end);
      const missed = then.length === 0 || then.some((t) => {
        if (t.updatedAt > end) return false;
        const s = statusOf(t, w.bySubject.get(t.id) ?? [], end);
        return s.isDue && (s.pickup === null || s.pickup === key); // bins may also go out in the morning
      });
      if (!missed) count();
      else if (streak.freezes > 0) streak.freezes--;
      else streak.current = 0;
    }
    streak.freezes = Math.min(MAX_FREEZES, streak.freezes + (bought.get(key) ?? 0));
    streak.best = Math.max(streak.best, streak.current);
    byDay.set(key, { streak: streak.current });
  }
  return { streak, byDay };
}

/** Garden % as it was at that moment, for the things that exist now. */
function healthAt(w: QuestWorld, at: number): number | null {
  return averageFreshness(w.trackables.filter((t) => t.deletedAt === null && !t.archived && t.createdAt <= at && (t.pausedUntil ?? 0) <= at)
    .map((t) => ({ effort: t.effort, freshness: statusOf(t, w.bySubject.get(t.id) ?? [], at).freshness })));
}
const noon = (day: number) => new Date(day).setHours(12, 0, 0, 0);

/** Weeks in a row, up to last week, with a garden of 70 % or more on average. */
function goodWeeks(w: QuestWorld, now: number): number {
  const first = w.events.find(isAction)?.occurredAt ?? Infinity;
  let weeks = 0;
  for (let week = addDays(startOfWeek(now), -7); week >= first - 6 * 86_400_000 && weeks < 520; week = addDays(week, -7)) {
    const days = [0, 1, 2, 3, 4, 5, 6].flatMap((d) => healthAt(w, noon(addDays(week, d))) ?? []);
    if (days.length === 0 || days.reduce((a, b) => a + b, 0) / days.length < 0.7) break;
    weeks++;
  }
  return weeks;
}

/** On-time completions in a row, up to the latest one. Repeats that earn nothing don't break it. */
export function onTimeRuns(events: readonly TendEvent[], ledger: ReadonlyMap<string, LedgerEntry>): Map<string, { current: number; best: number }> {
  const runs = new Map<string, { current: number; best: number }>();
  const seen = new Set<string>();
  for (const e of events) {
    const entry = e.type === 'completed' ? ledger.get(e.id) : undefined;
    if (!entry || entry.xp === 0) continue;
    const run = runs.get(e.subjectId) ?? { current: 0, best: 0 };
    // The very first time there is nothing to be late for
    run.current = entry.onTime || !seen.has(e.subjectId) ? run.current + 1 : 0;
    run.best = Math.max(run.best, run.current);
    seen.add(e.subjectId);
    runs.set(e.subjectId, run);
  }
  return runs;
}

/** Longest time, in days, without a missed pickup. */
function binDays(w: QuestWorld, now: number): number {
  let best = 0;
  let from: string | null = null;
  const today = dayKey(now);
  const pickups = w.trackables.filter((t) => t.kind === 'trash' && t.deletedAt === null)
    .flatMap((t) => (t.dates ?? []).filter((d) => d < today && parseDay(d) > t.createdAt).map((d) => ({ d, id: t.id }))).sort((a, b) => (a.d < b.d ? -1 : 1));
  for (const { d, id } of pickups) {
    const day = parseDay(d);
    const done = (w.bySubject.get(id) ?? []).some((e) => e.type !== 'snoozed' && e.occurredAt >= addDays(day, -1) && e.occurredAt < addDays(day, 1));
    if (!done) from = null;
    else {
      from ??= d;
      best = Math.max(best, dayDiff(day, parseDay(from)));
    }
  }
  return best;
}

function achievements(w: QuestWorld, ledger: Map<string, LedgerEntry>, streak: Streak, now: number): Omit<Achievement, 'unlockedAt'>[] {
  const count = (test: (e: TendEvent) => boolean) => w.events.filter(test).length;
  const cooked = w.events.filter((e) => e.type === 'cooked');
  const perRecipe = [...Map.groupBy(cooked, (e) => e.subjectId).values()].map((l) => l.length);
  const runs = onTimeRuns(w.events, ledger);
  const best = (test: (t: Trackable) => boolean) => Math.max(0, ...w.trackables.filter(test).map((t) => runs.get(t.id)?.best ?? 0));
  const alive = w.plants.map((p) => dayDiff(now, p.createdAt));
  let bloom = 0;
  const first = w.events.find(isAction)?.occurredAt ?? Infinity;
  while (bloom < 7) {
    const at = noon(addDays(now, -bloom));
    if (at < first || (healthAt(w, Math.min(at, now)) ?? 0) < 0.9) break;
    bloom++;
  }
  const a = (id: string, title: string, text: string, progress: number, target: number, hidden = false) => ({ id, title, text, hidden, target, progress: Math.min(progress, target) });
  return [
    a('first-sprout', 'First sprout', 'Set up your first room', w.rooms.length, 1),
    a('green-thumb', 'Green thumb', 'Have 5 plants', w.plants.length, 5),
    a('cookbook', 'Cookbook', 'Collect 10 recipes', w.recipes.length, 10),
    a('clockwork', 'Clockwork', 'Do one thing on time 10 times in a row', best((t) => t.kind !== 'trash'), 10),
    a('unbroken-7', 'A good week', 'Keep a 7-day streak', streak.best, 7),
    a('unbroken-30', 'Unbroken', 'Keep a 30-day streak', streak.best, 30),
    a('unbroken-100', 'Deep roots', 'Keep a 100-day streak', streak.best, 100),
    a('unbroken-365', 'Four seasons', 'Keep a 365-day streak', streak.best, 365),
    a('full-bloom', 'In full bloom', 'Keep the garden at 90% for 7 days', bloom, 7),
    a('zero-waste', 'Zero waste', 'Cook 5 times with everything already at home', cooked.filter((e) => e.payload.full === true).length, 5),
    a('explorer', 'Explorer', 'Cook 20 different recipes', perRecipe.length, 20),
    a('regular', 'Regular', 'Cook the same recipe 10 times', Math.max(0, ...perRecipe), 10),
    a('fresh-sheets', 'Fresh sheets', 'Change the sheets on time 6 times in a row', best((t) => /\b(?:sheets|lakan|sängkläder)\b/i.test(t.title)), 6),
    a('laundry-legend', 'Laundry legend', 'Finish 25 loads without a forgotten wash', count((e) => e.type === 'load_done' && e.payload.full === true), 25),
    a('never-miss', 'Never miss a bin', 'Catch every pickup for 3 months', binDays(w, now), 90),
    a('jungle', 'Jungle', 'Have 20 plants', w.plants.length, 20),
    a('survivor', 'Survivor', 'Keep a plant for a year', Math.max(0, ...alive), 365),
    a('night-owl', 'Night owl', 'Finish a chore after midnight', count((e) => e.type === 'completed' && new Date(e.occurredAt).getHours() < 4), 1, true),
    a('rescuer', 'Rescuer', 'Rescue 10 long-overdue chores', [...ledger.values()].filter((l) => l.rescued).length, 10, true),
  ];
}

/** Everything the game shows. A pure function of what was logged, so all devices agree. */
export function play(w: QuestWorld, now: number): Game {
  const { streak, byDay } = streakDays(w, now);
  const ledger = new Map(score(w.events, w.trackables, undefined, (at) => byDay.get(dayKey(at))?.streak ?? 0).map((l) => [l.eventId, l]));
  const xp = [...ledger.values()].reduce((n, l) => n + l.xp, 0);
  const level = levelFor(xp);

  const earned = new Map<string, TendEvent>();
  let spent = 0;
  let seeds = 0;
  let coins = Math.floor(xp / 10) + (level.level - 1) * LEVEL_COINS;
  const planted: TendEvent[] = [];
  for (const e of w.events) {
    const key = String(e.payload.key);
    if (e.type === 'earned' && !earned.has(key)) {
      earned.set(key, e);
      coins += num(e.payload.coins);
      seeds += num(e.payload.seeds);
    } else if (e.type === 'bought' || e.type === 'redeemed') {
      spent += Math.max(0, num(e.payload.price));
      if (e.payload.item === 'seed') seeds++;
    } else if (e.type === 'planted') {
      planted.push(e);
      seeds--;
    }
  }
  const activeDays = [...new Set(w.events.filter((e) => isAction(e) && e.occurredAt <= now).map((e) => dayKey(e.occurredAt)))].sort();
  const flowers = planted.map((e): Planted => {
    const day = dayKey(e.occurredAt);
    const flower = FLOWERS.find((f) => f === e.payload.flower) ?? FLOWERS[0];
    return { id: e.id, flower, stage: Math.min(3, activeDays.filter((d) => d > day).length) };
  });

  const withDone = <T extends Quest>(q: T) => ({ ...q, done: q.progress >= q.target || earned.has(q.key) });
  const quests = dailyQuests(w, now).map(withDone);
  const bonus = withDone(dayBonus(now, quests));
  const weekly = withDone(weeklyQuest(w, now));
  const list = achievements(w, ledger, streak, now).map((a) => ({ ...a, unlockedAt: earned.get(`achievement:${a.id}`)?.occurredAt ?? null }));

  // Also looks back a week: a notification button may have finished a quest while the app was closed
  const past = [1, 2, 3, 4, 5, 6].flatMap((d) => {
    const end = addDays(startOfDay(now), 1 - d) - 1;
    const qs = dailyQuests(w, end);
    return qs.length > 0 ? [...qs, dayBonus(end, qs)] : [];
  });
  const pending = [
    ...[...quests, ...(quests.length > 0 ? [bonus] : []), ...past, weekly, weeklyQuest(w, startOfWeek(now) - 1)].filter((q) => q.progress >= q.target),
    ...list.filter((a) => a.progress >= a.target).map((a) => ({ key: `achievement:${a.id}`, title: a.title, ...ACHIEVEMENT })),
  ].filter((r) => !earned.has(r.key)).map(({ key, title, coins: c, seeds: s }) => ({ key, title, coins: c, seeds: s }));

  return {
    ledger, xp, level, coins: Math.max(0, coins - spent), seeds: Math.max(0, seeds), streak, weeks: goodWeeks(w, now),
    quests, bonus, weekly, achievements: list, flowers, pending,
  };
}

const MINUTES = { S: 5, M: 15, L: 45 } as const;
/** The due chores worth most that fit in the time: neglected ones first, and small ones to fill the gaps. */
export function planQuickClean<T extends { t: Pick<Trackable, 'effort' | 'kind'>; s: { isDue: boolean; freshness: number | null } }>(tasks: readonly T[], minutes: number): T[] {
  let left = minutes;
  return tasks.filter((x) => x.s.isDue && x.t.kind === 'chore').sort((a, b) => (a.s.freshness ?? 1) - (b.s.freshness ?? 1) || MINUTES[a.t.effort] - MINUTES[b.t.effort])
    .filter((x) => { const fits = MINUTES[x.t.effort] <= left; if (fits) left -= MINUTES[x.t.effort]; return fits; });
}
