import type { TendEvent } from '@tend/schema';
import { dayKey } from './dates.ts';
import { activeEvents, dueWindowMs, effectiveReset, elapsedSince, freshness, intervalMs, isWatering, statusOf, type Schedulable } from './schedule.ts';

/** Bump `version` when values change, so history can be recomputed on purpose. */
export const RULES = {
  version: 1,
  effort: { S: 10, M: 25, L: 50 },
  kind: { watering: 8, refill: 8, reservoir_check: 3, fertilize: 10, repot: 40, trash: 10 } as Record<string, number>,
  /** Adding a plant is worth something too, up to a daily limit */
  addPlant: 20,
  addPlantPerDay: 5,
  cooked: 30,
  firstTime: 10,
  rated: 2,
  /** The same recipe pays once per meal */
  cookedCooldownMs: 12 * 3_600_000,
  trip: 20,
  tripsPerDay: 2,
  importRecipe: 10,
  writeRecipe: 20,
  addRecipePerDay: 5,
  sweepItem: 2,
  sweepPerDay: 30,
  load: { load_started: 5, load_moved: 5, load_done: 15 } as Record<string, number>,
  loadStepsPerDay: 12,
  power: 15,
  powerPerDay: 2,
  /** +1 % per day in a row */
  streakStep: 0.01,
  streakMax: 0.3,
  /** Extra for a full watering round, room or laundry load */
  fullSet: 0.25,
  setSize: 3,
  onTime: 1.2,
  rescue: 1.1,
  flowGapMs: 30 * 60_000,
  flow: [{ from: 6, multiplier: 1.5 }, { from: 3, multiplier: 1.25 }],
  /** As-needed items have no interval, so they use a fixed cooldown against farming. */
  asNeededCooldownMs: 12 * 3_600_000,
};

export type LedgerEntry = { eventId: string; xp: number; onTime: boolean; rescued: boolean; flow: number };

/**
 * Pure: the same events always give the same XP, on every device.
 * `streakAt` gives the daily streak at a moment.
 */
export function score(events: readonly TendEvent[], trackables: readonly Schedulable[], rules = RULES, streakAt: (at: number) => number = () => 0): LedgerEntry[] {
  const byId = new Map(trackables.map((t) => [t.id, t]));
  const lastReset = new Map<string, number>();
  const lastPaid = new Map<string, number>();
  const added = new Map<string, number>();
  const ledger: LedgerEntry[] = [];
  const cooked = new Set<string>();
  /** Counts up per day, and returns the count before this one. */
  const today = (what: string, at: number, n = 1): number => {
    const key = `${what}:${dayKey(at)}`;
    const before = added.get(key) ?? 0;
    added.set(key, before + n);
    return before;
  };
  let run = 0;
  let previousAt = -Infinity;

  const flowAt = (at: number): number => {
    run = at - previousAt <= rules.flowGapMs ? run + 1 : 1;
    previousAt = at;
    return rules.flow.find((f) => run >= f.from)?.multiplier ?? 1;
  };
  const plain = (e: TendEvent, xp: number, flow = 1) =>
    ledger.push({ eventId: e.id, xp: Math.round(xp * flow), onTime: false, rescued: false, flow });
  const streakBonus = (at: number) => 1 + Math.min(rules.streakMax, streakAt(at) * rules.streakStep);

  const bySubject = Map.groupBy(activeEvents(events), (e) => e.subjectId);
  const sets = new Map<string, { ids: Set<string>; xp: number; paid: boolean }>();
  /** The last action of a full round adds a share of what the round earned. */
  const setBonus = (t: Schedulable, at: number, xp: number): number => {
    const group = (x: Schedulable) => (isWatering(x.kind) ? 'water' : x.kind === 'chore' && x.roomId ? x.roomId : null);
    const name = group(t);
    if (!name) return 0;
    const key = `${name}:${dayKey(at)}`;
    const set = sets.get(key) ?? { ids: new Set(), xp: 0, paid: false };
    sets.set(key, set);
    set.ids.add(t.id);
    set.xp += xp;
    if (set.paid || set.ids.size < rules.setSize) return 0;
    const open = trackables.some((x) => group(x) === name && x.deletedAt === null && !x.archived && x.createdAt <= at
      && statusOf(x, bySubject.get(x.id) ?? [], at).isDue);
    if (open) return 0;
    set.paid = true;
    return Math.round(set.xp * rules.fullSet);
  };

  for (const e of activeEvents(events)) {
    if (e.type === 'created') {
      const recipe = e.subjectType === 'recipe';
      const paid = today(e.subjectType, e.occurredAt) < (recipe ? rules.addRecipePerDay : rules.addPlantPerDay);
      plain(e, !paid ? 0 : !recipe ? rules.addPlant : e.payload.via === 'import' ? rules.importRecipe : rules.writeRecipe);
      continue;
    }
    if (e.type === 'cooked') {
      const paid = lastPaid.get(e.subjectId);
      if (paid !== undefined && e.occurredAt - paid < rules.cookedCooldownMs) {
        plain(e, 0);
        continue;
      }
      lastPaid.set(e.subjectId, e.occurredAt);
      const bonus = (cooked.has(e.subjectId) ? 0 : rules.firstTime) + (typeof e.payload.rating === 'number' ? rules.rated : 0);
      cooked.add(e.subjectId);
      const flow = flowAt(e.occurredAt);
      ledger.push({ eventId: e.id, xp: Math.round(rules.cooked * flow * streakBonus(e.occurredAt)) + bonus, onTime: false, rescued: false, flow });
      continue;
    }
    if (e.type === 'shopped') {
      if (today('trip', e.occurredAt) < rules.tripsPerDay) plain(e, rules.trip * streakBonus(e.occurredAt), flowAt(e.occurredAt));
      else plain(e, 0);
      continue;
    }
    if (e.type === 'swept') {
      const xp = Math.max(0, Number(e.payload.count) || 0) * rules.sweepItem;
      plain(e, Math.min(xp, Math.max(0, rules.sweepPerDay - today('sweep', e.occurredAt, xp))));
      continue;
    }
    if (e.type === 'powered') {
      plain(e, today('power', e.occurredAt) < rules.powerPerDay ? rules.power : 0);
      continue;
    }
    const loadXp = rules.load[e.type];
    if (loadXp !== undefined) {
      // Each step of a load pays once, whatever is clicked back and forth
      const step = `${e.type}:${e.subjectId}`;
      if (lastPaid.has(step) || today('load', e.occurredAt) >= rules.loadStepsPerDay) plain(e, 0);
      else {
        lastPaid.set(step, e.occurredAt);
        const cycle = e.payload.full === true ? Object.values(rules.load).reduce((a, b) => a + b, 0) * rules.fullSet : 0;
        plain(e, loadXp * streakBonus(e.occurredAt) + cycle, flowAt(e.occurredAt));
      }
      continue;
    }
    const t = byId.get(e.subjectId);
    if (!t || e.type === 'snoozed') continue;
    const last = lastReset.get(t.id);
    lastReset.set(t.id, effectiveReset(t, e));
    if (e.type !== 'completed') continue;

    const interval = intervalMs(t, last ?? e.occurredAt);
    const cooldown = interval === null ? rules.asNeededCooldownMs : interval / 2;
    // All bins of a pickup day count as one task
    const payKey = t.kind === 'trash' ? 'trash' : t.id;
    const paid = lastPaid.get(payKey);
    if (paid !== undefined && e.occurredAt - paid < cooldown) {
      ledger.push({ eventId: e.id, xp: 0, onTime: false, rescued: false, flow: 1 });
      continue;
    }
    lastPaid.set(payKey, e.occurredAt);

    const flow = flowAt(e.occurredAt);

    let onTime = t.scheduleType === 'calendar';
    let rescued = false;
    if (interval !== null && last !== undefined) {
      const elapsed = elapsedSince(t, last, e.occurredAt, interval);
      onTime = Math.abs(elapsed - interval) <= dueWindowMs(t, interval);
      rescued = !onTime && freshness(elapsed, interval) === 0;
    }
    const base = rules.kind[t.kind] ?? rules.effort[t.effort];
    const xp = Math.round(base * (e.payload.light === true ? 0.5 : 1) * flow * (onTime ? rules.onTime : 1) * (rescued ? rules.rescue : 1) * streakBonus(e.occurredAt));
    ledger.push({ eventId: e.id, xp: xp + setBonus(t, e.occurredAt, xp), onTime, rescued, flow });
  }
  return ledger;
}

/** Total XP needed to reach level n. Everyone starts at level 1. */
export const xpForLevel = (n: number): number => (n <= 1 ? 0 : Math.round(100 * n ** 1.6));

export function levelFor(xp: number): { level: number; into: number; needed: number } {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level++;
  const floor = xpForLevel(level);
  return { level, into: xp - floor, needed: xpForLevel(level + 1) - floor };
}

const TITLES = ['Seedling', 'Sprout', 'Gardener', 'Grower', 'Groundskeeper', 'Head Gardener', 'Master Gardener'];
/** A new title every 5 levels. */
export const titleFor = (level: number): string => TITLES[Math.min(TITLES.length - 1, Math.floor(level / 5))]!;
