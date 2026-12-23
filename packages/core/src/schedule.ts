import type { Plant, TendEvent, Trackable } from '@tend/schema';
import { addDays, dayKey, parseDay, startOfDay } from './dates.ts';

export const DAY = 86_400_000;

export type Effort = Trackable['effort'];
/** The parts of a trackable the calculations need. */
export type Schedulable = Pick<
  Trackable,
  'id' | 'scheduleType' | 'intervalDays' | 'dueWindowPct' | 'seasonal' | 'effort' | 'kind' | 'createdAt'
  | 'pausedUntil' | 'archived' | 'deletedAt' | 'firstDueAt' | 'activeMonths' | 'dates'
> & { roomId?: string | null };

/** Drops undone events and the undo markers. Returns events oldest first. */
export function activeEvents(events: readonly TendEvent[]): TendEvent[] {
  const undone = new Set(events.filter((e) => e.type === 'undone').map((e) => e.payload.eventId));
  return events
    .filter((e) => e.type !== 'undone' && !undone.has(e.id))
    .sort((a, b) => a.occurredAt - b.occurredAt || (a.id < b.id ? -1 : 1));
}

const monthOf = (t: number) => new Date(t).getMonth() + 1;
const monthStart = (t: number, offset: number) => new Date(new Date(t).getFullYear(), new Date(t).getMonth() + offset, 1).getTime();
const inSeason = (t: Schedulable, at: number) => t.activeMonths === null || t.activeMonths.includes(monthOf(at));

/** First day of the active season `at` lies in. */
function seasonStart(t: Schedulable, at: number): number {
  let i = 0;
  while (i > -11 && inSeason(t, monthStart(at, i - 1))) i--;
  return monthStart(at, i);
}
function nextSeason(t: Schedulable, at: number): number {
  let i = 1;
  while (i < 12 && !inSeason(t, monthStart(at, i))) i++;
  return monthStart(at, i);
}

/** Interval in ms, including the seasonal multiplier for the month of `at`. Null without an interval. */
export function intervalMs(t: Schedulable, at: number): number | null {
  if (t.scheduleType !== 'interval' || t.intervalDays === null) return null;
  return t.intervalDays * DAY * (t.seasonal?.months.includes(monthOf(at)) ? t.seasonal.multiplier : 1);
}

/** Tolerance around the due date: a share of the interval, at least one day. */
export function dueWindowMs(t: Schedulable, interval: number): number {
  return Math.max(DAY, interval * t.dueWindowPct);
}

/** A quick, light completion only buys half the interval, so it counts as done half an interval earlier. */
export function effectiveReset(t: Schedulable, e: TendEvent): number {
  return e.payload.light === true ? e.occurredAt - (intervalMs(t, e.occurredAt) ?? 0) / 2 : e.occurredAt;
}

/** Time since the last reset. The months out of season don't count against it. */
export function elapsedSince(t: Schedulable, reset: number, at: number, interval: number): number {
  return at - (t.activeMonths && inSeason(t, at) ? Math.max(reset, seasonStart(t, at) - interval) : reset);
}

export function pickupsLeft(t: Schedulable, at: number): number {
  const today = dayKey(at);
  return t.dates?.filter((d) => d >= today).length ?? 0;
}

export type TrackableStatus = {
  lastDoneAt: number | null;
  /** Start of the due day, or the exact time a snooze ends. Null for as-needed items. */
  nextDueAt: number | null;
  /** 0..1, or null when there is nothing to measure against. */
  freshness: number | null;
  isDue: boolean;
  /** Bins only: the next pickup that hasn't been handled */
  pickup: string | null;
};

export function freshness(elapsed: number, interval: number): number {
  return Math.min(1, Math.max(0, 1 - Math.max(0, elapsed / interval - 0.5)));
}

/** `events` must already be filtered with activeEvents(). */
export function statusOf(t: Schedulable, events: readonly TendEvent[], now: number): TrackableStatus {
  let lastDoneAt: number | null = null;
  let resetAt: number | null = null; // a skip also restarts the interval
  let resetDuring = now;
  let snoozedUntil = 0;
  const resets: number[] = [];
  for (const e of events) {
    if (e.subjectId !== t.id || e.occurredAt > now) continue;
    if (e.type === 'snoozed') {
      if (typeof e.payload.until === 'number') snoozedUntil = e.payload.until;
      continue;
    }
    if (e.type === 'completed') lastDoneAt = e.occurredAt;
    resetAt = effectiveReset(t, e);
    resetDuring = e.occurredAt;
    resets.push(e.occurredAt);
    snoozedUntil = 0;
  }
  const status = (scheduled: number | null, fresh: number | null, pickup: string | null = null): TrackableStatus => {
    const nextDueAt = scheduled === null ? null : Math.max(startOfDay(scheduled), snoozedUntil, t.pausedUntil ?? 0);
    return { lastDoneAt, nextDueAt, freshness: fresh, isDue: nextDueAt !== null && nextDueAt <= now, pickup };
  };

  if (t.scheduleType === 'calendar') {
    const today = dayKey(now);
    const next = [...(t.dates ?? [])].sort().find((d) => {
      const day = parseDay(d);
      return d >= today && !resets.some((r) => r >= addDays(day, -1) && r < addDays(day, 1));
    });
    return next ? status(addDays(parseDay(next), -1), null, next) : status(null, null);
  }

  const interval = intervalMs(t, resetDuring);
  if (interval === null) return status(null, null);
  // Never done: due from its first date, half fresh at that point, so it's neither perfect nor neglected.
  const first = t.firstDueAt ?? t.createdAt;
  let scheduled = resetAt === null ? first : resetAt + interval;
  if (!inSeason(t, scheduled)) scheduled = nextSeason(t, scheduled);
  if (!inSeason(t, now)) return status(scheduled > now ? scheduled : nextSeason(t, now), null);
  if (t.activeMonths) scheduled = Math.max(scheduled, scheduled <= now ? seasonStart(t, now) : 0);
  return status(scheduled, freshness(elapsedSince(t, resetAt ?? first - interval, now, interval), interval));
}

const WEIGHT: Record<Effort, number> = { S: 1, M: 2, L: 3 };

/** Effort-weighted average freshness, 0..1. Null when nothing has a schedule yet. */
export function homeHealth(trackables: readonly Schedulable[], events: readonly TendEvent[], now: number): number | null {
  const active = activeEvents(events);
  return averageFreshness(trackables
    .filter((t) => !t.archived && t.deletedAt === null && (t.pausedUntil ?? 0) <= now)
    .map((t) => ({ effort: t.effort, freshness: statusOf(t, active, now).freshness })));
}
export function averageFreshness(items: readonly { effort: Effort; freshness: number | null }[]): number | null {
  let sum = 0;
  let weights = 0;
  for (const i of items) {
    if (i.freshness === null) continue;
    sum += i.freshness * WEIGHT[i.effort];
    weights += WEIGHT[i.effort];
  }
  return weights === 0 ? null : sum / weights;
}

const VERBS: Record<string, string> = { watering: 'Water', refill: 'Refill', fertilize: 'Fertilize', repot: 'Repot' };
export const isWatering = (kind: string): boolean => kind === 'watering' || kind === 'refill';
/** Plant tasks take the plant's current name, so a rename shows everywhere. */
export function taskTitle(t: Pick<Trackable, 'kind' | 'title'>, plant: Pick<Plant, 'name'> | undefined): string {
  return plant ? `${VERBS[t.kind] ?? t.title} ${plant.name}` : t.title;
}
