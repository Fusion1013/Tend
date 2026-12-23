import { MAX_OPS_PER_PUSH, ROW_TABLES, type Op, type PullResponse, type PushResponse } from '@tend/schema';
import { ApiError, api } from '../api.ts';
import { dataTables, db, setOnChange, setServerTime } from './db.ts';

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error' | 'signedOut';
let state: SyncState = 'idle';
const listeners = new Set<() => void>();
export const syncStore = {
  get: () => state,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};
const setState = (s: SyncState) => { state = s; listeners.forEach((fn) => fn()); };

async function pushAll() {
  for (;;) {
    let size = 0;
    const batch = (await db.outbox.orderBy('n').limit(MAX_OPS_PER_PUSH).toArray())
      // The server takes 1 MB at a time, and recipes can be long
      .filter((b, i) => { size += JSON.stringify(b.op).length; return i === 0 || size < 400_000; });
    if (batch.length === 0) return;
    const { rejected, serverTime } = await api<PushResponse>('/sync/push', { ops: batch.map((b) => b.op) });
    setServerTime(serverTime);
    await db.transaction('rw', db.outbox, db.rejected, async () => {
      await db.rejected.bulkAdd(rejected.map((r) => ({ op: batch[r.index]!.op, reason: r.reason })));
      await db.outbox.bulkDelete(batch.map((b) => b.n));
    });
  }
}

/** The server's database was replaced: offer it everything held here, then read it from the start. */
async function reupload(epoch: string) {
  await db.transaction('rw', [...dataTables, 'meta'], async () => {
    const ops: Op[] = [
      ...(await Promise.all(ROW_TABLES.map(async (table) =>
        (await db.table(table).toArray()).map((data) => ({ op: 'upsert', table, data }) as Op)))).flat(),
      ...(await db.event.toArray()).map((data) => ({ op: 'event' as const, data })),
    ];
    await db.outbox.clear(); // `ops` already includes anything that was still waiting
    await db.outbox.bulkAdd(ops.map((op) => ({ op })));
    await db.meta.bulkPut([{ key: 'epoch', value: epoch }, { key: 'cursor', value: 0 }]);
  });
}

/** Returns false when a re-upload is needed first. */
async function pullAll(): Promise<boolean> {
  for (;;) {
    const since = Number((await db.meta.get('cursor'))?.value ?? 0);
    const page = await api<PullResponse>(`/sync/pull?since=${since}`);
    setServerTime(page.serverTime);
    const epoch = (await db.meta.get('epoch'))?.value;
    if (epoch !== undefined && epoch !== page.epoch) {
      await reupload(page.epoch);
      return false;
    }
    await db.transaction('rw', [...dataTables, 'meta'], async () => {
      // An edit made while this request was running must not be overwritten.
      const waiting = new Set((await db.outbox.toArray()).map((o) => o.op.data.id));
      for (const c of page.changes) {
        if (waiting.has(c.data.id)) continue;
        await db.table(c.table).put(c.data);
      }
      await db.meta.bulkPut([{ key: 'cursor', value: page.cursor }, { key: 'epoch', value: page.epoch }]);
    });
    if (!page.hasMore) return true;
  }
}

async function run() {
  setState('syncing');
  try {
    // One sync at a time, also across several open tabs
    await navigator.locks.request('tend-sync', async () => {
      await pushAll();
      if (!(await pullAll())) {
        await pushAll();
        await pullAll();
      }
    });
    setState('idle');
  } catch (e) {
    if (e instanceof ApiError) setState(e.status === 401 ? 'signedOut' : 'error');
    else if (e instanceof TypeError) setState('offline');
    else {
      console.error(e);
      setState('error');
    }
  }
}

let current: Promise<void> | null = null;
let again = false;
/** Calls during a running sync are combined into one more run after it. */
export function syncNow(): Promise<void> {
  if (current) {
    again = true;
    return current;
  }
  current = (async () => {
    do {
      again = false;
      await run();
    } while (again);
  })().finally(() => { current = null; });
  return current;
}

export function startSync(): () => void {
  let timer: ReturnType<typeof setTimeout>;
  setOnChange(() => {
    clearTimeout(timer);
    timer = setTimeout(syncNow, 2000);
  });
  const onVisible = () => { if (document.visibilityState === 'visible') void syncNow(); };
  const interval = setInterval(onVisible, 60_000);
  window.addEventListener('online', syncNow);
  document.addEventListener('visibilitychange', onVisible);
  void syncNow();
  return () => {
    setOnChange(() => {});
    clearTimeout(timer);
    clearInterval(interval);
    window.removeEventListener('online', syncNow);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
