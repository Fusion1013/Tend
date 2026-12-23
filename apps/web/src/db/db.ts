import Dexie, { type EntityTable, type Table } from 'dexie';
import { ROW_TABLES, type Ingredient, type LaundryLoad, type LaundryType, type Op, type Plant, type Recipe, type Room, type ShoppingItem, type TendEvent, type Trackable, type Treat } from '@tend/schema';
import { uuidv7 } from '@tend/core';

type Meta = { key: string; value: string | number };

export const db = new Dexie('tend') as Dexie & {
  room: EntityTable<Room, 'id'>;
  plant: EntityTable<Plant, 'id'>;
  trackable: EntityTable<Trackable, 'id'>;
  ingredient: EntityTable<Ingredient, 'id'>;
  recipe: EntityTable<Recipe, 'id'>;
  shoppingItem: EntityTable<ShoppingItem, 'id'>;
  laundryType: EntityTable<LaundryType, 'id'>;
  laundryLoad: EntityTable<LaundryLoad, 'id'>;
  reward: EntityTable<Treat, 'id'>;
  event: EntityTable<TendEvent, 'id'>;
  outbox: EntityTable<{ n: number; op: Op }, 'n'>;
  /** Changes the server refused. Kept so nothing disappears silently. */
  rejected: EntityTable<{ n: number; op: Op; reason: string }, 'n'>;
  meta: Table<Meta, string>;
};
db.version(1).stores({
  room: 'id', trackable: 'id', event: 'id, subjectId', outbox: '++n', rejected: '++n', meta: 'key',
});
const phase1Defaults = { plantId: null, firstDueAt: null, activeMonths: null, dates: null, color: null, notes: '' };
db.version(2).stores({ plant: 'id' }).upgrade(async (tx) => {
  await tx.table('trackable').toCollection().modify((t: object) => { Object.assign(t, { ...phase1Defaults, ...t }); });
  // Read everything once more, in case plants went past while this device ran the old version
  await tx.table('meta').delete('cursor');
});
db.version(3).stores({ ingredient: 'id', recipe: 'id', shoppingItem: 'id' });
db.version(4).stores({ laundryType: 'id', laundryLoad: 'id', reward: 'id' }).upgrade(async (tx) => {
  await tx.table('trackable').toCollection().modify((t: object) => { Object.assign(t, { laundryTypeId: null, ...t }); });
  await tx.table('meta').delete('cursor');
});
export const dataTables = [...ROW_TABLES, 'event', 'outbox'];

let clockOffset = Number(localStorage.getItem('tend.clockOffset')) || 0;
export function setServerTime(serverTime: number) {
  clockOffset = serverTime - Date.now();
  localStorage.setItem('tend.clockOffset', String(clockOffset));
}
/** Device time corrected to the server's clock, so edits from two devices compare fairly. */
export const now = () => Date.now() + clockOffset;

let onChange = () => {};
export const setOnChange = (fn: () => void) => { onChange = fn; };

/** Every write goes to the local table and the outbox together, or not at all. */
export async function write(...ops: Op[]) {
  await db.transaction('rw', dataTables, async () => {
    for (const op of ops) {
      await db.table(op.op === 'event' ? 'event' : op.table).put(op.data);
      await db.outbox.add({ op });
    }
  });
  onChange();
}

export const newRow = () => {
  const at = now();
  return { id: uuidv7(at), createdAt: at, updatedAt: at, deletedAt: null };
};
/** A changed copy that is always newer than the original, also right after another edit. */
export const changed = <T extends { updatedAt: number }>(row: T, patch: Partial<T> = {}): T =>
  ({ ...row, ...patch, updatedAt: Math.max(now(), row.updatedAt + 1) });
export const removed = <T extends { updatedAt: number; deletedAt: number | null }>(row: T): T =>
  changed(row, { deletedAt: now() } as Partial<T>);

export const saveRoom = (data: Room): Op => ({ op: 'upsert', table: 'room', data });
export const savePlant = (data: Plant): Op => ({ op: 'upsert', table: 'plant', data });
export const saveIngredient = (data: Ingredient): Op => ({ op: 'upsert', table: 'ingredient', data });
export const saveRecipe = (data: Recipe): Op => ({ op: 'upsert', table: 'recipe', data });
export const saveItem = (data: ShoppingItem): Op => ({ op: 'upsert', table: 'shoppingItem', data });
export const saveType = (data: LaundryType): Op => ({ op: 'upsert', table: 'laundryType', data });
export const saveLoad = (data: LaundryLoad): Op => ({ op: 'upsert', table: 'laundryLoad', data });
export const saveReward = (data: Treat): Op => ({ op: 'upsert', table: 'reward', data });
export const saveTask = (data: Trackable): Op => ({ op: 'upsert', table: 'trackable', data });

export const newTask = (o: Pick<Trackable, 'title'> & Partial<Trackable>): Trackable => ({
  ...newRow(), ...phase1Defaults, laundryTypeId: null, module: 'cleaning', kind: 'chore', icon: '', roomId: null, scheduleType: 'interval',
  intervalDays: 7, dueWindowPct: 0.15, seasonal: null, effort: 'S', pausedUntil: null, archived: false, ...o,
});

export function newEvent(
  subjectId: string, type: TendEvent['type'], payload: TendEvent['payload'] = {}, occurredAt = now(),
  subjectType: TendEvent['subjectType'] = 'trackable',
): TendEvent {
  return { id: uuidv7(now()), type, subjectType, subjectId, occurredAt, recordedAt: now(), source: 'app', payload };
}
/** Puts every row back as it was before `ops`. Rows that didn't exist are removed. */
export async function reverter(ops: Op[]): Promise<() => Op[]> {
  const before = await Promise.all(ops.map(async (op) => (op.op === 'upsert' ? { op, old: await db.table(op.table).get(op.data.id) } : null)));
  return () => before.flatMap((b) => (b ? [{ ...b.op, data: b.old ? changed(b.old) : removed(b.op.data) } as Op] : []));
}
export const logEvents = (events: TendEvent[]) => write(...events.map((data) => ({ op: 'event' as const, data })));
