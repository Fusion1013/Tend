import { describe, expect, it } from 'vitest';
import type { LaundryLoad, Room, TendEvent, Trackable } from '@tend/schema';
import { DAY, FORGOTTEN_MS, activeEvents, addDays, dailyQuests, dayKey, dryLoad, finishLoad, keyId, loadPhase, onTimeRuns, planQuickClean, play, score, startLoad, startOfDay, streakDays, type QuestWorld } from './index.ts';

const T0 = new Date(2026, 5, 1, 12).getTime(); // a Monday
const on = (day: number, hour = 12) => addDays(startOfDay(T0), day) + hour * 3_600_000;
let n = 0;
const ev = (at: number, o: Partial<TendEvent> = {}): TendEvent => ({
  id: `e${String(n++).padStart(5, '0')}`, type: 'completed', subjectType: 'trackable', subjectId: 'a', occurredAt: at, recordedAt: at, source: 'app', payload: {}, ...o,
});
const task = (o: Partial<Trackable> = {}): Trackable => ({
  id: 'a', createdAt: T0 - 5 * DAY, updatedAt: T0 - 5 * DAY, deletedAt: null, module: 'cleaning', kind: 'chore', title: 'Vacuum', icon: '', roomId: null,
  scheduleType: 'interval', intervalDays: 1, dueWindowPct: 0.15, seasonal: null, effort: 'S', pausedUntil: null, archived: false, plantId: null,
  firstDueAt: null, activeMonths: null, dates: null, color: null, notes: '', laundryTypeId: null, ...o,
});
const world = (events: TendEvent[], o: Partial<QuestWorld> = {}): QuestWorld => {
  const active = activeEvents(events);
  return { rooms: [], plants: [], trackables: [task()], recipes: [], loads: [], pantry: [], events: active, bySubject: Map.groupBy(active, (e) => e.subjectId), ...o };
};
const streak = (events: TendEvent[], now: number, o: Partial<QuestWorld> = {}) => streakDays(world(events, o), now).streak;
const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ev(on(from + i)));

describe('streaks', () => {
  it('counts days in a row, and today is never lost before it is over', () => {
    expect(streak(days(0, 4), on(4))).toMatchObject({ current: 5, today: true });
    expect(streak(days(0, 4), on(5, 23))).toMatchObject({ current: 5, today: false });
    expect(streak(days(0, 4), on(6))).toMatchObject({ current: 0, best: 5 });
  });
  it('counts a day off when nothing was due', () => {
    expect(streak([ev(on(0)), ev(on(5))], on(5), { trackables: [task({ intervalDays: 5 })] })).toMatchObject({ current: 6 });
  });
  it('uses a freeze by itself, earned every 7 days, two at most', () => {
    expect(streak(days(0, 6), on(6))).toMatchObject({ current: 7, freezes: 1 });
    expect(streak([...days(0, 6), ...days(8, 8)], on(8))).toMatchObject({ current: 8, freezes: 0 });
    expect(streak([...days(0, 6), ...days(9, 9)], on(9)).current).toBe(1);
    expect(streak(days(0, 29), on(29)).freezes).toBe(2);
    expect(streak([...days(0, 1), ev(on(1), { type: 'bought', payload: { item: 'freeze', price: 60 } }), ...days(3, 3)], on(3))).toMatchObject({ current: 3, freezes: 0 });
  });
  it('lets the bins go out in the morning', () => {
    const bin = task({ kind: 'trash', scheduleType: 'calendar', intervalDays: null, dates: [dayKey(on(2)), dayKey(on(9))] });
    expect(streak([ev(on(0)), ev(on(2, 6))], on(2), { trackables: [bin] }).current).toBe(3);
    expect(streak([ev(on(0))], on(3), { trackables: [bin] }).current).toBe(0);
  });
  it('is not broken by skips, snoozes or a changed interval', () => {
    const later = task({ updatedAt: on(4) });
    expect(streak([...days(0, 1), ev(on(3))], on(3), { trackables: [later] }).current).toBe(4);
    expect(streak([ev(on(0)), ev(on(1), { type: 'skipped' }), ev(on(2))], on(2)).current).toBe(3);
  });
  it('adds up to 30 % XP', () => {
    const at = (s: number) => score([ev(T0, { subjectId: 'x' })], [task({ id: 'x', effort: 'L' })], undefined, () => s)[0]!.xp;
    expect([at(0), at(10), at(90)]).toEqual([50, 55, 65]);
  });
});

describe('full sets', () => {
  const water = ['a', 'b', 'c'].map((id) => task({ id, kind: 'watering', module: 'plants', plantId: `p${id}`, intervalDays: 7 }));
  it('pays 25 % of the round with the last plant, once', () => {
    const e = [ev(T0), ev(T0 + 1, { subjectId: 'b' }), ev(T0 + 2, { subjectId: 'c' })];
    const xp = score(e, water).map((l) => l.xp);
    expect(xp).toEqual([8, 8, 10 + 7]); // 8 + 8 + 10 (flow), and a quarter of 26
    expect(score(e.slice(0, 2), water).map((l) => l.xp)).toEqual([8, 8]);
  });
  it('pays every step of a load once, with a bonus for a full cycle', () => {
    const load = (type: TendEvent['type'], at: number, payload = {}) => ev(at, { type, subjectType: 'laundry', subjectId: 'l', payload });
    const e = [load('load_started', T0), load('load_started', T0 + 1), load('load_moved', T0 + 2 * 3_600_000), load('load_done', T0 + DAY, { full: true })];
    expect(score(e, []).map((l) => l.xp)).toEqual([5, 0, 5, 21]);
  });
});

describe('laundry', () => {
  const load: LaundryLoad = { id: 'l', createdAt: 0, updatedAt: 0, deletedAt: null, typeId: 't', state: 'waiting', startedAt: null, washEndsAt: null, dryStartedAt: null, dryEndsAt: null, doneAt: null };
  it('follows the clock between the steps', () => {
    const washing = { ...load, ...startLoad(load, 60, T0).patch };
    const end = T0 + 3_600_000;
    expect([loadPhase(washing, end - 1), loadPhase(washing, end)]).toEqual(['washing', 'wet']);
    const drying = { ...washing, ...dryLoad(washing, { dryMin: 60 }, end + 60_000).patch };
    expect([loadPhase(drying, end + 60_000), loadPhase(drying, end + 61 * 60_000)]).toEqual(['drying', 'dry']);
    expect(finishLoad(drying, end + DAY).event.payload.full).toBe(true);
    const late = { ...washing, ...dryLoad(washing, { dryMin: 60 }, end + FORGOTTEN_MS + 1).patch };
    expect(finishLoad(late, end + DAY).event.payload.full).toBe(false);
    expect(finishLoad(washing, end).event.payload.full).toBe(false);
  });
});

describe('quests', () => {
  const room: Room = { id: 'r', createdAt: 0, updatedAt: 0, deletedAt: null, name: 'Kitchen', icon: '', sort: 1 };
  const chores = ['a', 'b', 'c'].map((id) => task({ id, title: `Chore ${id}`, roomId: 'r', intervalDays: 7 }));
  it('are the same on every device and do not change while you finish them', () => {
    const w = (events: TendEvent[]) => world(events, { rooms: [room], trackables: chores });
    const before = dailyQuests(w([]), on(0, 9));
    expect(before.map((q) => q.title)).toContain('Do 2 chores in the kitchen');
    const after = dailyQuests(w([ev(on(0, 10)), ev(on(0, 10), { subjectId: 'b' })]), on(0, 22));
    expect(after.map((q) => q.key)).toEqual(before.map((q) => q.key));
    expect(after.find((q) => q.key.includes('room'))).toMatchObject({ progress: 2, target: 2 });
  });
  it('never ask for what is not due or not set up', () => {
    const q = dailyQuests(world([ev(on(-1))], { trackables: [task({ intervalDays: 30 })] }), on(0));
    expect(q.map((x) => x.title).sort()).toEqual(['Add a plant', 'Add a recipe']);
  });
  it('become rewards once, also when finished yesterday with the app closed', () => {
    const w = (extra: TendEvent[]) => world([ev(on(0)), ...extra], { trackables: [task({ intervalDays: 7 })] });
    const quest = play(w([]), on(1)).pending.find((p) => p.key.startsWith(`day:${dayKey(on(0))}:chores`))!;
    expect(quest).toMatchObject({ coins: 5 });
    const claimed = play(w([1, 2].map(() => ev(on(1), { type: 'earned', subjectType: 'garden', payload: { ...quest } }))), on(1));
    expect(claimed.pending.map((p) => p.key)).not.toContain(quest.key);
    expect(claimed.coins - play(w([]), on(1)).coins).toBe(5); // the double from another device doesn't count
  });
});

describe('garden', () => {
  it('spends acorns, plants seeds, and grows them on active days only', () => {
    const e = [
      ev(on(0), { type: 'earned', payload: { key: 'k', coins: 100, seeds: 1 } }),
      ev(on(0), { type: 'bought', payload: { item: 'seed', price: 30 } }),
      ev(on(0), { type: 'planted', payload: { flower: 'daisy' } }), ev(on(1)), ev(on(5)),
    ];
    const g = play(world(e), on(9));
    expect(g).toMatchObject({ seeds: 1, flowers: [{ flower: 'daisy', stage: 2 }] });
    expect(g.coins).toBe(70 + Math.floor(g.xp / 10));
  });
  it('unlocks achievements from history', () => {
    const e = Array.from({ length: 10 }, (_, i) => ev(on(i * 5)));
    const g = play(world(e, { trackables: [task({ intervalDays: 5 })] }), on(45));
    expect(g.achievements.find((a) => a.id === 'clockwork')).toMatchObject({ progress: 10, target: 10 });
    expect(g.pending.map((p) => p.key)).toContain('achievement:clockwork');
    expect(onTimeRuns(world([...e, ev(on(60))], {}).events, g.ledger).get('a')).toEqual({ current: 10, best: 10 });
    expect(new Set(g.achievements.map((a) => a.id)).size).toBe(g.achievements.length);
  });
  it('fits a quick clean in the time, neglected chores first', () => {
    const t = (id: string, effort: Trackable['effort'], freshness: number) => ({ t: task({ id, effort }), s: { isDue: true, freshness } });
    const list = [t('small', 'S', 0.5), t('large', 'L', 0), t('medium', 'M', 0.2)];
    expect(planQuickClean(list, 20).map((x) => x.t.id)).toEqual(['medium', 'small']);
    expect(planQuickClean(list, 60).map((x) => x.t.id)).toEqual(['large', 'medium']);
  });
  it('gives a stable id that the server accepts', () => {
    expect(keyId('a')).toBe(keyId('a'));
    expect(new Set(Array.from({ length: 5000 }, (_, i) => keyId(`day:${i}`))).size).toBe(5000);
    expect(keyId('x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('stays quick after two years of use', () => {
    const list = Array.from({ length: 40 }, (_, i) => task({ id: `t${i}`, createdAt: on(0), updatedAt: on(0), intervalDays: 5 + (i % 10) }));
    const e = list.flatMap((t) => Array.from({ length: Math.floor(730 / t.intervalDays!) }, (_, k) => ev(on(k * t.intervalDays!), { subjectId: t.id })));
    const w = world(e, { trackables: list });
    const start = performance.now();
    play(w, on(730));
    const ms = performance.now() - start;
    console.log(`play: ${e.length} events in ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(1500);
  });
});
