import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { DAY } from '@tend/core';
import { pushSchema, reminderSettingsSchema } from '@tend/schema';
import { createAuth } from './auth.ts';
import type { Config } from './config.ts';
import { getEpoch, type Db } from './db.ts';
import { ImportError, importRecipe } from './importer.ts';
import { createAction, enqueue, runAction, vapidKeys } from './notify.ts';
import { activeChannels, getReminders, saveReminders } from './reminders.ts';
import { actionToken, apiToken, job, pushSubscription } from './schema.ts';
import { createShortcuts, createToken } from './shortcuts.ts';
import { pull, push } from './sync.ts';

const TEST_DELAY_MS = 10_000;
/** Gives an open app time to ring by itself and cancel the notification */
const TIMER_GRACE_MS = 4_000;

export function createApp(db: Db, config: Config, loadRecipe = importRecipe) {
  const app = new Hono();
  const { app: auth, requireAuth } = createAuth(db, config);

  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"],
      frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"],
    },
  }));
  app.onError((e, c) => {
    console.error(e);
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });

  app.get('/healthz', (c) => {
    getEpoch(db);
    return c.json({ ok: true });
  });

  app.use('/api/*', bodyLimit({ maxSize: 1024 * 1024 }));
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  // Notification buttons: called by the ntfy app without a cookie, so the token is the permission.
  // POST only, so link previews and crawlers can't trigger one.
  app.post('/api/actions/:token', (c) =>
    runAction(db, c.req.param('token')) === 'ok' ? c.json({ ok: true }) : c.json({ error: 'This button has expired' }, 410));

  // Called by the Shortcuts app with its own key, so there is no cookie and no origin
  app.route('/api/shortcuts', createShortcuts(db, loadRecipe));

  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('origin') !== config.publicOrigin) {
      return c.json({ error: 'Wrong origin' }, 403);
    }
    await next();
  });
  app.route('/api/auth', auth);
  app.use('/api/*', requireAuth);

  app.post('/api/sync/push', async (c) => {
    const body = pushSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Invalid request' }, 400);
    return c.json(push(db, body.data.ops));
  });
  app.get('/api/sync/pull', (c) => {
    const since = z.coerce.number().int().nonnegative().safeParse(c.req.query('since') ?? '0');
    if (!since.success) return c.json({ error: 'Invalid cursor' }, 400);
    return c.json({ ...pull(db, since.data), epoch: getEpoch(db), serverTime: Date.now() });
  });

  const imports: number[] = [];
  app.post('/api/recipes/import', async (c) => {
    const body = z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "That doesn't look like a web address" }, 400);
    const minuteAgo = Date.now() - 60_000;
    while (imports[0] !== undefined && imports[0] < minuteAgo) imports.shift();
    if (imports.length >= 20) return c.json({ error: 'Too many imports at once. Try again in a minute' }, 429);
    imports.push(Date.now());
    try {
      return c.json(await loadRecipe(body.data.url));
    } catch (e) {
      if (e instanceof ImportError) return c.json({ error: e.message }, 422);
      throw e;
    }
  });

  app.get('/api/keys', (c) => c.json(db.select({ id: apiToken.id, label: apiToken.label, createdAt: apiToken.createdAt, lastUsedAt: apiToken.lastUsedAt }).from(apiToken).all()));
  app.post('/api/keys', async (c) => {
    const body = z.object({ label: z.string().trim().min(1).max(60) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Give the key a name' }, 400);
    return c.json(createToken(db, body.data.label));
  });
  app.post('/api/keys/:id/remove', (c) => {
    db.delete(apiToken).where(eq(apiToken.id, c.req.param('id'))).run();
    return c.json({ ok: true });
  });

  /** Cooking timers: rings the phone when the app is in the background. The app cancels it when it rang itself. */
  app.post('/api/timers', async (c) => {
    const now = Date.now();
    const body = z.object({ id: z.uuid(), title: z.string().min(1).max(100), message: z.string().max(200), endsAt: z.number().int().min(now - 60_000).max(now + DAY) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Invalid timer' }, 400);
    const { id, title, message, endsAt } = body.data;
    for (const channel of activeChannels(db, config)) enqueue(db, { channel, title, message, path: '/', actions: [] }, endsAt + TIMER_GRACE_MS, `timer:${id}:${channel}`);
    return c.json({ ok: true });
  });
  app.post('/api/timers/:id/cancel', (c) => {
    db.delete(job).where(and(inArray(job.id, ['ntfy', 'webpush'].map((ch) => `timer:${c.req.param('id')}:${ch}`)), eq(job.status, 'pending'))).run();
    return c.json({ ok: true });
  });

  app.get('/api/reminders', (c) => c.json(getReminders(db)));
  app.post('/api/reminders', async (c) => {
    const body = reminderSettingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Invalid settings' }, 400);
    saveReminders(db, body.data);
    return c.json(body.data);
  });

  app.get('/api/notify/config', (c) => c.json({
    vapidPublicKey: vapidKeys(db).publicKey,
    ntfy: config.ntfy && { server: config.ntfy.publicUrl, topic: config.ntfy.topic },
  }));
  app.post('/api/notify/subscribe', async (c) => {
    const body = z.object({
      endpoint: z.url({ protocol: /^https$/ }), keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Invalid subscription' }, 400);
    const { endpoint, keys } = body.data;
    db.insert(pushSubscription).values({ endpoint, ...keys, createdAt: Date.now() })
      .onConflictDoUpdate({ target: pushSubscription.endpoint, set: keys }).run();
    return c.json({ ok: true });
  });
  /** Waits 10 s before sending, so you can lock the phone and see the real thing. */
  app.post('/api/notify/test', async (c) => {
    const body = z.object({ channel: z.enum(['ntfy', 'webpush']) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'Invalid channel' }, 400);
    const action = createAction(db, config, 'test');
    const jobId = enqueue(db, {
      channel: body.data.channel, title: 'Tend', message: 'Notifications work. Try the button below.',
      path: '/', actions: [{ label: 'Done', url: action.url }],
    }, Date.now() + TEST_DELAY_MS);
    return c.json({ jobId, actionId: action.id });
  });
  app.get('/api/notify/test/:jobId/:actionId', (c) => {
    const j = db.select().from(job).where(eq(job.id, c.req.param('jobId'))).get();
    const a = db.select().from(actionToken).where(eq(actionToken.id, c.req.param('actionId'))).get();
    if (!j || !a) return c.json({ error: 'Not found' }, 404);
    return c.json({ status: j.status, error: j.error, pressed: a.usedAt !== null });
  });
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (config.webDir) {
    const index = readFileSync(join(config.webDir, 'index.html'), 'utf8');
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
    });
    app.use('*', async (c, next) => {
      await next();
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-cache');
    });
    app.get('/', (c) => c.html(index));
    app.use('*', serveStatic({ root: config.webDir }));
    app.get('/assets/*', (c) => c.notFound());
    app.get('*', (c) => c.html(index)); // client-side routes
  }
  return app;
}
