import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DAY, FORGOTTEN_MS, dayDiff, dryLoad, finishLoad, loadPhase, uuidv7 } from '@tend/core';
import type { TendEvent } from '@tend/schema';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { alreadySent, sendOnce, type Draft } from './reminders.ts';
import { laundryLoad, laundryType } from './schema.ts';
import { insertEvent, saveRow } from './sync.ts';

type Tx = Pick<Db, 'select' | 'insert' | 'update'>;

/** Moves a load one step on. Does nothing when it is already past that step. */
export function advanceLoad(tx: Tx, id: string, action: 'dry' | 'put_away', source: TendEvent['source'], now: number): boolean {
  const found = tx.select().from(laundryLoad).where(and(eq(laundryLoad.id, id), isNull(laundryLoad.deletedAt))).get();
  if (!found || (action === 'dry' ? found.state !== 'washing' : found.state !== 'washing' && found.state !== 'drying')) return false;
  const { seq: _, ...load } = found;
  const type = tx.select().from(laundryType).where(eq(laundryType.id, load.typeId)).get();
  const { patch, event } = action === 'dry' ? dryLoad(load, { dryMin: type?.dryMin ?? 60 }, now) : finishLoad(load, now);
  saveRow(tx, 'laundryLoad', { ...load, ...patch, updatedAt: Math.max(now, load.updatedAt + 1) });
  insertEvent(tx, { id: uuidv7(now), subjectType: 'laundry', subjectId: id, occurredAt: now, recordedAt: now, source, ...event });
  return true;
}

/** Washer and dryer timers were started on purpose, so they may ring at night. A drying rack can wait until morning. */
const isNight = (now: number) => { const h = new Date(now).getHours(); return h >= 22 || h < 7; };

/** Called every second by the worker. Looks at the loads as they are now, so a changed or cancelled load needs no cleanup. */
export function planLaundry(db: Db, config: Config, now = Date.now()): void {
  const loads = db.select().from(laundryLoad).where(and(inArray(laundryLoad.state, ['washing', 'drying']), isNull(laundryLoad.deletedAt))).all();
  for (const l of loads) {
    const phase = loadPhase(l, now);
    if (phase !== 'wet' && phase !== 'dry') continue;
    const end = (phase === 'wet' ? l.washEndsAt : l.dryEndsAt)!;
    if (now - end > 3 * DAY) continue; // the server was off for long, or the load was abandoned
    const type = db.select().from(laundryType).where(eq(laundryType.id, l.typeId)).get();
    const name = type?.name ?? 'Laundry';
    const rack = type?.drying === 'rack';

    let step: string;
    let draft: Omit<Draft, 'path' | 'buttons'>;
    if (phase === 'wet') {
      const forgotten = now - end >= FORGOTTEN_MS;
      step = forgotten ? 'wet' : 'washed';
      draft = { title: forgotten ? `Still in the washer: ${name}` : `Washed: ${name}`, message: rack ? 'Ready to hang up' : 'Ready for the dryer' };
    } else {
      if (rack && isNight(now)) continue;
      const nextDay = dayDiff(now, end) >= 1 && new Date(now).getHours() >= 18 && !isNight(now);
      step = nextDay ? 'waiting' : 'dry';
      draft = { title: nextDay ? `Waiting to be put away: ${name}` : `Dry: ${name}`, message: 'Fold it and put it away' };
    }
    const id = `${step}:${l.id}:${end}`;
    if (alreadySent(db, id)) continue;
    sendOnce(db, config, id, {
      ...draft, path: '/q/laundry',
      buttons: [phase === 'wet' ? { label: rack ? 'Hung up' : 'In the dryer', ids: [l.id], action: 'dry' } : { label: 'Put away', ids: [l.id], action: 'put_away' }],
    }, now);
  }
}
