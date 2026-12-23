import { and, eq, gte, isNull, lte } from 'drizzle-orm';
import * as webpush from 'web-push';
import { DAY, activeEvents, uuidv7 } from '@tend/core';
import { newToken, sha256 } from './auth.ts';
import type { Config } from './config.ts';
import { getOrCreateMeta, type Db } from './db.ts';
import { advanceLoad } from './laundry.ts';
import { actionToken, event, job, pushSubscription, type ActionKind } from './schema.ts';
import { completeTrackable, insertEvent } from './sync.ts';

export type Channel = 'ntfy' | 'webpush';
export type Notification = {
  channel: Channel;
  title: string;
  message: string;
  path: string;
  actions: { label: string; url: string }[];
};

const MAX_ATTEMPTS = 4;
const ACTION_MS = 2 * DAY;

export function vapidKeys(db: Db): { publicKey: string; privateKey: string } {
  return JSON.parse(getOrCreateMeta(db, 'vapid', () => JSON.stringify(webpush.generateVAPIDKeys())));
}

/** One button in a notification: random, single use, expires after 48 h. Only the hash is stored. */
export function createAction(db: Pick<Db, 'insert'>, config: Config, action: ActionKind, trackableIds: string[] = []) {
  const token = newToken();
  const id = uuidv7();
  db.insert(actionToken).values({ id, tokenHash: sha256(token), action, trackableIds, createdAt: Date.now(), expiresAt: Date.now() + ACTION_MS }).run();
  return { id, url: `${config.publicOrigin}/api/actions/${token}` };
}

/** Pressing a button twice is harmless: only the first press counts. */
export function runAction(db: Db, token: string, now = Date.now()): 'ok' | 'invalid' {
  return db.transaction((tx) => {
    const row = tx.select().from(actionToken).where(eq(actionToken.tokenHash, sha256(token))).get();
    if (!row || row.expiresAt < now) return 'invalid';
    if (row.usedAt !== null) return 'ok';
    tx.update(actionToken).set({ usedAt: now }).where(and(eq(actionToken.id, row.id), isNull(actionToken.usedAt))).run();
    if (row.action === 'dry' || row.action === 'put_away') {
      for (const id of row.trackableIds) advanceLoad(tx, id, row.action, 'notification', now);
      return 'ok';
    }
    for (const subjectId of row.action === 'test' ? [] : row.trackableIds) {
      // Already logged in the app since this notification was sent: don't log it twice.
      const since = tx.select().from(event).where(and(eq(event.subjectId, subjectId), gte(event.occurredAt, row.createdAt))).all();
      if (activeEvents(since).some((e) => e.type === 'completed' || e.type === 'skipped')) continue;
      if (row.action === 'done') {
        completeTrackable(tx, subjectId, 'notification', now);
        continue;
      }
      insertEvent(tx, {
        id: uuidv7(now), subjectType: 'trackable', subjectId, occurredAt: now, recordedAt: now,
        source: 'notification', type: 'snoozed', payload: { until: now + DAY },
      });
    }
    return 'ok';
  }, { behavior: 'immediate' });
}

/** A fixed id makes the job happen once, however often it is planned. */
export function enqueue(db: Pick<Db, 'insert'>, payload: Notification, runAt: number, id = uuidv7()): string {
  db.insert(job).values({ id, kind: 'notify', runAt, payload, status: 'pending' }).onConflictDoNothing().run();
  return id;
}

async function sendNtfy(config: Config, n: Notification) {
  if (!config.ntfy) throw new Error('ntfy is not configured');
  const res = await fetch(config.ntfy.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.ntfy.token}` },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      topic: config.ntfy.topic, title: n.title, message: n.message, click: config.publicOrigin + n.path,
      actions: n.actions.slice(0, 3).map((a) => ({
        action: 'http', label: a.label, url: a.url, method: 'POST',
        clear: n.actions.length === 1, // with several buttons, the others must stay usable
      })),
    }),
  });
  if (!res.ok) throw new Error(`ntfy answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function sendWebPush(db: Db, config: Config, n: Notification) {
  const subs = db.select().from(pushSubscription).all();
  const failures: unknown[] = [];
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(n),
        { vapidDetails: { subject: config.publicOrigin.startsWith('https:') ? config.publicOrigin : 'https://localhost', ...vapidKeys(db) }, timeout: 10_000 },
      );
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) db.delete(pushSubscription).where(eq(pushSubscription.endpoint, s.endpoint)).run();
      else failures.push(e);
    }
  }
  // Retrying after a partial success would show the notification twice on the others.
  if (sent === 0) throw failures[0] ?? new Error('No browser is subscribed');
}

/** A worker that stopped mid-job leaves it as running. Call once at start. */
export const recoverJobs = (db: Db) => db.update(job).set({ status: 'pending' }).where(eq(job.status, 'running')).run();

export async function runDueJobs(db: Db, config: Config, now = Date.now()): Promise<number> {
  const due = db.select().from(job).where(and(eq(job.status, 'pending'), lte(job.runAt, now))).orderBy(job.runAt).limit(20).all();
  for (const j of due) {
    const attempts = j.attempts + 1;
    db.update(job).set({ status: 'running', attempts }).where(eq(job.id, j.id)).run();
    try {
      const n = j.payload as Notification;
      await (n.channel === 'ntfy' ? sendNtfy(config, n) : sendWebPush(db, config, n));
      db.update(job).set({ status: 'done', error: null }).where(eq(job.id, j.id)).run();
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const failed = attempts >= MAX_ATTEMPTS;
      console.error(`Notification ${j.id} attempt ${attempts} failed: ${error}`);
      db.update(job).set({ status: failed ? 'failed' : 'pending', error, runAt: now + 5_000 * 4 ** (attempts - 1) })
        .where(eq(job.id, j.id)).run();
    }
  }
  return due.length;
}
