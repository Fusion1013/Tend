import { and, eq, gt, isNull } from 'drizzle-orm';
import { opSchema, type Change, type LaundryLoad, type PushResponse, type RowOf, type RowTable, type TendEvent } from '@tend/schema';
import { uuidv7 } from '@tend/core';
import { nextSeq, type Db } from './db.ts';
import { event, ingredient, laundryLoad, laundryType, plant, recipe, reward, room, shoppingItem, trackable } from './schema.ts';

const PAGE = 500;
const tables = { room, plant, trackable, ingredient, recipe, shoppingItem, laundryType, laundryLoad, reward } satisfies Record<RowTable, unknown>;

export function insertEvent(tx: Pick<Db, 'select' | 'insert'>, data: TendEvent): void {
  if (tx.select({ id: event.id }).from(event).where(eq(event.id, data.id)).get()) return;
  tx.insert(event).values({ ...data, seq: nextSeq(tx) }).run();
}

type Tx = Pick<Db, 'select' | 'insert' | 'update'>;
/** Writes a row that the server itself made or changed, so every device receives it. */
export function saveRow<T extends RowTable>(tx: Tx, name: T, row: RowOf<T>): void {
  const table = tables[name];
  const values = { ...row, seq: nextSeq(tx) } as never;
  tx.insert(table).values(values).onConflictDoUpdate({ target: table.id, set: values }).run();
}
/** Marks something as done on behalf of a notification button or a Shortcut. */
export function completeTrackable(tx: Tx, subjectId: string, source: TendEvent['source'], now: number): void {
  insertEvent(tx, { id: uuidv7(now), type: 'completed', subjectType: 'trackable', subjectId, occurredAt: now, recordedAt: now, source, payload: {} });
  const typeId = tx.select().from(trackable).where(eq(trackable.id, subjectId)).get()?.laundryTypeId;
  if (!typeId || !tx.select().from(laundryType).where(and(eq(laundryType.id, typeId), isNull(laundryType.deletedAt))).get()) return;
  const waiting = tx.select().from(laundryLoad).where(and(eq(laundryLoad.typeId, typeId), eq(laundryLoad.state, 'waiting'), isNull(laundryLoad.deletedAt))).get();
  if (!waiting) saveRow(tx, 'laundryLoad', newLoad(typeId, now));
}
export const newLoad = (typeId: string, now: number): LaundryLoad => ({
  id: uuidv7(now), createdAt: now, updatedAt: now, deletedAt: null, typeId, state: 'waiting',
  startedAt: null, washEndsAt: null, dryStartedAt: null, dryEndsAt: null, doneAt: null,
});

export function push(db: Db, ops: unknown[], now = Date.now()): PushResponse {
  const rejected: PushResponse['rejected'] = [];
  db.transaction((tx) => {
    ops.forEach((raw, index) => {
      const parsed = opSchema.safeParse(raw);
      if (!parsed.success) {
        rejected.push({ index, reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
        return;
      }
      const op = parsed.data;
      if (op.op === 'event') return insertEvent(tx, op.data);

      const table = tables[op.table];
      // A device clock running ahead must not win every future conflict.
      const data = { ...op.data, updatedAt: Math.min(op.data.updatedAt, now) };
      const current = tx.select({ updatedAt: table.updatedAt }).from(table).where(eq(table.id, data.id)).get();
      if (!current) {
        tx.insert(table).values({ ...data, seq: nextSeq(tx) } as never).run();
      } else if (data.updatedAt > current.updatedAt) {
        tx.update(table).set({ ...data, seq: nextSeq(tx) } as never).where(eq(table.id, data.id)).run();
      } else if (data.updatedAt < current.updatedAt) {
        // Lost the conflict: send the winning row out again, so the losing device gets it.
        tx.update(table).set({ seq: nextSeq(tx) }).where(eq(table.id, data.id)).run();
      }
    });
  }, { behavior: 'immediate' });
  return { rejected, serverTime: now };
}

export function pull(db: Db, since: number, limit = PAGE): { changes: Change[]; cursor: number; hasMore: boolean } {
  const all = db.transaction((tx) => Object.entries({ ...tables, event }).flatMap(([name, table]) =>
    tx.select().from(table).where(gt(table.seq, since)).orderBy(table.seq).limit(limit + 1).all()
      .map(({ seq, ...data }) => ({ table: name, seq, data }) as Change)))
    .sort((a, b) => a.seq - b.seq);
  const changes = all.slice(0, limit);
  return { changes, cursor: changes.at(-1)?.seq ?? since, hasMore: all.length > limit };
}
