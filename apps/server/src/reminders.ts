import { and, eq, isNull } from 'drizzle-orm';
import {
  activeEvents, addDays, dayKey, isWatering, pickupsLeft, startOfDay, statusOf, taskTitle, type TrackableStatus,
} from '@tend/core';
import { defaultReminders, reminderSettingsSchema, type ReminderSettings, type Trackable } from '@tend/schema';
import type { Config } from './config.ts';
import { getMeta, type Db } from './db.ts';
import { createAction, enqueue, type Channel, type Notification } from './notify.ts';
import { event, ingredient, job, meta, plant, pushSubscription, trackable, type ActionKind } from './schema.ts';

export function getReminders(db: Db): ReminderSettings {
  const saved = getMeta(db, 'reminders');
  return saved ? reminderSettingsSchema.parse(JSON.parse(saved)) : defaultReminders;
}
export function saveReminders(db: Db, value: ReminderSettings): void {
  const json = JSON.stringify(value);
  db.insert(meta).values({ key: 'reminders', value: json }).onConflictDoUpdate({ target: meta.key, set: { value: json } }).run();
}

const MORNING = '06:30';
/** After this long, a missed reminder (server was off) is dropped instead of sent late. */
const GRACE_MS = 3 * 3_600_000;

function isTime(now: number, time: string): boolean {
  const [h, m] = time.split(':').map(Number);
  const at = new Date(now).setHours(h!, m!, 0, 0);
  return now >= at && now < at + GRACE_MS;
}

export type Item = { t: Trackable; s: TrackableStatus; title: string; plantName: string | undefined };

export function loadItems(db: Db, now: number): Item[] {
  const plants = new Map(db.select().from(plant).where(isNull(plant.deletedAt)).all().map((p) => [p.id, p]));
  const active = activeEvents(db.select().from(event).all());
  return db.select().from(trackable).where(isNull(trackable.deletedAt)).all()
    .filter((t) => !t.archived && (t.plantId === null || plants.has(t.plantId)))
    .map((t) => {
      const p = t.plantId === null ? undefined : plants.get(t.plantId);
      return { t, s: statusOf(t, active, now), title: taskTitle(t, p), plantName: p?.name };
    });
}

export function joinNames(names: string[], max = 4): string {
  const shown = names.length > max ? [...names.slice(0, max - 1), `${names.length - max + 1} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Food at home that is best before tomorrow. */
const expiring = (db: Db, now: number): string[] =>
  db.select().from(ingredient).where(and(isNull(ingredient.deletedAt), eq(ingredient.bestBefore, dayKey(addDays(now, 1))))).all()
    .filter((i) => i.stock === 'plenty' || i.stock === 'low').map((i) => i.name);

export type Draft = Omit<Notification, 'channel' | 'actions'> & { buttons: { label: string; ids: string[]; action?: ActionKind }[] };

function digest(items: Item[], now: number, useSoon: string[]): Draft | null {
  const due = items.filter((i) => i.s.isDue);
  const water = due.filter((i) => isWatering(i.t.kind));
  const bins = due.filter((i) => i.t.kind === 'trash');
  const other = due.filter((i) => !water.includes(i) && !bins.includes(i))
    .sort((a, b) => (a.s.freshness ?? 1) - (b.s.freshness ?? 1));
  const low = items.filter((i) => i.t.kind === 'trash' && (i.t.dates?.length ?? 0) > 0 && pickupsLeft(i.t, now) <= 2);

  const lines = [
    water.length > 0 && `Water: ${joinNames(water.map((i) => i.plantName ?? i.title))}`,
    other.length > 0 && joinNames(other.map((i) => i.title)),
    bins.length > 0 && `Bins: ${joinNames(bins.map((i) => i.t.title))}`,
    useSoon.length > 0 && `Best before tomorrow: ${joinNames(useSoon)}`,
    low.length > 0 && `Pickup dates are running out for ${joinNames(low.map((i) => i.t.title))}`,
  ].filter((l) => l !== false);
  const count = water.length + other.length + (bins.length > 0 ? 1 : 0);
  // Running low on dates alone is worth one message a week, not one a day
  if (count === 0 && useSoon.length === 0 && !(low.length > 0 && new Date(now).getDay() === 1)) return null;
  return {
    title: count === 0 ? (useSoon.length > 0 ? 'Use it soon' : 'Add more pickup dates') : `${count} ${count === 1 ? 'thing' : 'things'} today`,
    message: lines.join('\n'), path: '/',
    buttons: [
      ...(water.length > 0 ? [{ label: water.length === 1 ? 'Watered' : 'All watered', ids: water.map((i) => i.t.id) }] : []),
      ...other.map((i) => ({ label: `Done: ${i.title}`, ids: [i.t.id] })),
    ].slice(0, 3),
  };
}

function trash(items: Item[], pickupDay: string, title: string): Draft | null {
  const bins = items.filter((i) => i.t.kind === 'trash' && i.s.isDue && i.s.pickup === pickupDay);
  if (bins.length === 0) return null;
  return { title, message: joinNames(bins.map((i) => i.t.title)), path: '/', buttons: [{ label: 'Done', ids: bins.map((i) => i.t.id) }] };
}

export const activeChannels = (db: Db, config: Config): Channel[] => [
  ...(config.ntfy ? ['ntfy' as const] : []),
  ...(db.select().from(pushSubscription).limit(1).all().length > 0 ? ['webpush' as const] : []),
];
export const alreadySent = (db: Db, id: string): boolean => db.select({ id: job.id }).from(job).where(eq(job.id, id)).get() !== undefined;
/** Marks the reminder as handled, also when there is nothing to say, and queues it for every channel. */
export function sendOnce(db: Db, config: Config, id: string, draft: Draft | null, now: number): void {
  const channels = activeChannels(db, config);
  db.transaction((tx) => {
    tx.insert(job).values({ id, kind: 'notify', runAt: now, payload: {}, status: 'done' }).run();
    if (!draft) return;
    const { buttons, ...text } = draft;
    for (const channel of channels) {
      const actions = buttons.map((b) => ({ label: b.label, url: createAction(tx, config, b.action ?? 'done', b.ids).url }));
      enqueue(tx, { ...text, channel, actions }, now, `${id}:${channel}`);
    }
  }, { behavior: 'immediate' });
}

/** Called every second by the worker, so it only does real work once per reminder and day. */
export function planReminders(db: Db, config: Config, now = Date.now()): void {
  const settings = getReminders(db);
  const today = dayKey(now);
  const plans: { key: string; when: boolean; draft: (items: Item[]) => Draft | null }[] = [
    { key: 'digest', when: settings.digest && isTime(now, settings.digestTime), draft: (i) => digest(i, now, expiring(db, now)) },
    { key: 'trash-evening', when: settings.trash && isTime(now, settings.trashTime),
      draft: (i) => trash(i, dayKey(addDays(startOfDay(now), 1)), 'Put the bins out tonight') },
    { key: 'trash-morning', when: settings.trash && isTime(now, MORNING), draft: (i) => trash(i, today, 'Bins are collected today') },
  ];
  for (const p of plans) {
    const id = `${p.key}:${today}`;
    if (!p.when || alreadySent(db, id)) continue;

    const draft = p.draft(loadItems(db, now));
    sendOnce(db, config, id, draft, now);
  }
}
