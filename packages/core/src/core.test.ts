import { describe, expect, it } from 'vitest';
import type { TendEvent } from '@tend/schema';
import { DAY, activeEvents, dayKey, everyWeeks, homeHealth, pickupsLeft, startOfDay, taskTitle, levelFor, score, statusOf, titleFor, uuidv7, xpForLevel, type Schedulable } from './index.ts';

const T0 = new Date(2026, 5, 1, 12).getTime();
const make = (o: Partial<Schedulable> = {}): Schedulable => ({
  id: 'a', scheduleType: 'interval', intervalDays: 10, dueWindowPct: 0.15, seasonal: null, effort: 'S',
  kind: 'chore', createdAt: T0, pausedUntil: null, archived: false, deletedAt: null, firstDueAt: null, activeMonths: null, dates: null, ...o,
});
let n = 0;
const ev = (at: number, o: Partial<TendEvent> = {}): TendEvent => ({
  id: `e${String(n++).padStart(4, '0')}`, type: 'completed', subjectType: 'trackable', subjectId: 'a',
  occurredAt: at, recordedAt: at, source: 'app', payload: {}, ...o,
});

describe('schedule', () => {
  it('is due from the morning of the due day, not before', () => {
    const e = [ev(T0)]; // at noon
    const day = startOfDay(T0 + 10 * DAY);
    expect(statusOf(make(), e, day - 1).isDue).toBe(false);
    expect(statusOf(make(), e, day)).toMatchObject({ isDue: true, nextDueAt: day });
  });
  it('keeps full freshness for half the interval and reaches 0 at 1.5x', () => {
    const at = (d: number) => statusOf(make(), [ev(T0)], T0 + d * DAY).freshness;
    expect([at(0), at(5), at(10), at(15), at(40)]).toEqual([1, 1, 0.5, 0, 0]);
  });
  it('treats a new item as due and half fresh', () => {
    expect(statusOf(make(), [], T0)).toMatchObject({ lastDoneAt: null, nextDueAt: startOfDay(T0), freshness: 0.5, isDue: true });
  });
  it('stretches the interval in season', () => {
    const t = make({ seasonal: { months: [6], multiplier: 1.5 } });
    expect(statusOf(t, [ev(T0)], T0).nextDueAt).toBe(startOfDay(T0 + 15 * DAY));
  });
  it('snoozes until the given time, and completing clears the snooze', () => {
    const due = T0 + 10 * DAY;
    const snooze = ev(due, { type: 'snoozed', payload: { until: due + 3 * DAY } });
    expect(statusOf(make(), [ev(T0), snooze], due + DAY).isDue).toBe(false);
    expect(statusOf(make(), [ev(T0), snooze], due + 3 * DAY).isDue).toBe(true);
    expect(statusOf(make(), [ev(T0), snooze, ev(due + DAY)], due + DAY).nextDueAt).toBe(startOfDay(due + 11 * DAY));
  });
  it('restarts the interval on a skip but keeps the last completion date', () => {
    const s = statusOf(make(), [ev(T0), ev(T0 + 9 * DAY, { type: 'skipped' })], T0 + 9 * DAY);
    expect(s).toMatchObject({ lastDoneAt: T0, nextDueAt: startOfDay(T0 + 19 * DAY) });
  });
  it('is not due while paused', () => {
    expect(statusOf(make({ pausedUntil: T0 + 30 * DAY }), [ev(T0)], T0 + 20 * DAY).isDue).toBe(false);
  });
  it('reverts to the previous completion when the latest is undone', () => {
    const last = ev(T0 + 5 * DAY);
    const undo = ev(T0 + 5 * DAY + 1, { type: 'undone', payload: { eventId: last.id } });
    expect(statusOf(make(), activeEvents([ev(T0), last, undo]), T0 + 6 * DAY).lastDoneAt).toBe(T0);
  });
  it('weights home health by effort and ignores archived items', () => {
    const list = [make(), make({ id: 'b', effort: 'L' }), make({ id: 'c', archived: true })];
    // a is fresh (1 x 1), b was never done (0.5 x 3)
    expect(homeHealth(list, [ev(T0)], T0)).toBeCloseTo(2.5 / 4);
    expect(homeHealth([], [], T0)).toBeNull();
  });
});

describe('first dates, light completions and seasons', () => {
  const at = (m: number, d: number, y = 2026) => new Date(y, m - 1, d, 12).getTime();
  it('waits for the first due date', () => {
    const t = make({ firstDueAt: T0 + 4 * DAY });
    expect(statusOf(t, [], T0)).toMatchObject({ isDue: false, freshness: expect.closeTo(0.9) });
    expect(statusOf(t, [], T0 + 4 * DAY)).toMatchObject({ isDue: true, freshness: 0.5 });
  });
  it('gives a light completion half the interval and half the XP', () => {
    const light = [ev(T0, { payload: { light: true } })];
    expect(statusOf(make(), light, T0)).toMatchObject({ nextDueAt: startOfDay(T0 + 5 * DAY), freshness: 1 });
    expect(score(light, [make()])[0]!.xp).toBe(5);
  });
  const feed = make({ intervalDays: 30, activeMonths: [4, 5, 6, 7, 8], kind: 'fertilize' });
  it('rests out of season and returns gently on the first day of the next one', () => {
    const e = [ev(at(8, 20))];
    expect(statusOf(feed, e, at(11, 5))).toMatchObject({ isDue: false, freshness: null, nextDueAt: startOfDay(at(4, 1, 2027)) });
    const april = statusOf(feed, e, startOfDay(at(4, 1, 2027)));
    expect(april).toMatchObject({ isDue: true, freshness: expect.closeTo(0.5) });
    expect(score([...e, ev(at(4, 1, 2027))], [feed])[1]).toMatchObject({ onTime: true, rescued: false });
  });
  it('drops an overdue seasonal task when its season ends', () => {
    expect(statusOf(feed, [ev(at(7, 1))], at(9, 2))).toMatchObject({ isDue: false, nextDueAt: startOfDay(at(4, 1, 2027)) });
  });
  it('handles a season that is not over at New Year', () => {
    const t = make({ activeMonths: [11, 12, 1] });
    expect(statusOf(t, [ev(at(12, 28))], at(1, 7, 2027))).toMatchObject({ isDue: true, freshness: 0.5 });
  });
  it('names plant tasks after the plant', () => {
    expect(taskTitle({ kind: 'refill', title: 'x' }, { name: 'Monty' })).toBe('Refill Monty');
    expect(taskTitle({ kind: 'chore', title: 'Vacuum' }, undefined)).toBe('Vacuum');
  });
});

describe('bins', () => {
  const bin = make({ scheduleType: 'calendar', intervalDays: null, kind: 'trash', dates: ['2026-06-24', '2026-06-10'] });
  const at = (d: number, h: number) => new Date(2026, 5, d, h).getTime();
  it('is due from the day before until the end of the pickup day', () => {
    expect(statusOf(bin, [], at(8, 23))).toMatchObject({ isDue: false, pickup: '2026-06-10' });
    expect(statusOf(bin, [], at(9, 0)).isDue).toBe(true);
    expect(statusOf(bin, [], at(10, 23)).isDue).toBe(true);
    expect(statusOf(bin, [], at(11, 0))).toMatchObject({ isDue: false, pickup: '2026-06-24' });
  });
  it('moves on to the next pickup once done', () => {
    expect(statusOf(bin, [ev(at(9, 20))], at(9, 21))).toMatchObject({ isDue: false, pickup: '2026-06-24' });
    expect(statusOf(bin, [ev(at(9, 20)), ev(at(23, 20))], at(23, 21))).toMatchObject({ pickup: null, nextDueAt: null });
  });
  it('pays once per pickup day for all bins together', () => {
    const e = [ev(at(9, 20)), ev(at(9, 20) + 1000, { subjectId: 'b' }), ev(at(23, 20))];
    expect(score(e, [bin, { ...bin, id: 'b' }]).map((l) => l.xp)).toEqual([12, 0, 12]);
  });
  it('fills in a year of dates across daylight saving changes', () => {
    const d = everyWeeks('2026-12-27', 2);
    expect(d).toHaveLength(27);
    expect(d.slice(0, 2)).toEqual(['2026-12-27', '2027-01-10']);
    expect(new Set(d.map((k) => new Date(`${k}T12:00`).getDay()))).toEqual(new Set([0]));
    expect(pickupsLeft(bin, at(11, 1))).toBe(1);
    expect(dayKey(at(9, 0))).toBe('2026-06-09');
  });
});

describe('scoring', () => {
  const xp = (e: TendEvent[], t = [make()]) => score(e, t).map((l) => l.xp);
  it('gives base XP, plus the on-time bonus inside the window', () => {
    expect(xp([ev(T0), ev(T0 + 10 * DAY)])).toEqual([10, 12]);
    expect(xp([ev(T0), ev(T0 + 13 * DAY)])).toEqual([10, 10]);
  });
  it('rewards a rescue', () => {
    expect(xp([ev(T0), ev(T0 + 20 * DAY)])).toEqual([10, 11]);
  });
  it('pays once per half interval', () => {
    expect(xp([ev(T0), ev(T0 + 1), ev(T0 + 4.9 * DAY), ev(T0 + 5 * DAY)])).toEqual([10, 0, 0, 10]);
  });
  it('adds the flow bonus from the 3rd and 6th action', () => {
    const list = Array.from({ length: 7 }, (_, i) => make({ id: `t${i}`, effort: 'L' }));
    const e = list.map((t, i) => ev(T0 + i * 60_000, { subjectId: t.id }));
    expect(xp(e, list)).toEqual([50, 50, 63, 63, 63, 75, 75]);
  });
  it('rewards adding plants, up to five a day', () => {
    const add = (at: number) => ev(at, { type: 'created', subjectType: 'plant', subjectId: `p${at}` });
    expect(xp([0, 1, 2, 3, 4, 5].map((i) => add(T0 + i)))).toEqual([20, 20, 20, 20, 20, 0]);
  });
  it('takes back XP on undo and never pays for skips', () => {
    const done = ev(T0);
    expect(xp([done, ev(T0 + 1, { type: 'undone', payload: { eventId: done.id } })])).toEqual([]);
    expect(xp([ev(T0, { type: 'skipped' })])).toEqual([]);
  });
  it('does not depend on the order events arrive in', () => {
    const e = [ev(T0), ev(T0 + 10 * DAY), ev(T0 + 20 * DAY)];
    expect(score([...e].reverse(), [make()])).toEqual(score(e, [make()]));
  });
});

describe('levels and ids', () => {
  it('changes level exactly at the threshold', () => {
    expect(levelFor(0).level).toBe(1);
    expect(levelFor(xpForLevel(2) - 1).level).toBe(1);
    expect(levelFor(xpForLevel(2))).toMatchObject({ level: 2, into: 0 });
  });
  it('gives a title every 5 levels', () => {
    expect([1, 4, 5, 10, 500].map(titleFor)).toEqual(['Seedling', 'Seedling', 'Sprout', 'Gardener', 'Master Gardener']);
  });
  it('creates valid, time-ordered UUIDv7 values', () => {
    expect(uuidv7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7(1000) < uuidv7(2000)).toBe(true);
  });
});
