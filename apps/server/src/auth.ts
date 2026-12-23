import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { eq, lt } from 'drizzle-orm';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { passkey, session, user } from './schema.ts';

const COOKIE = 'tend_session';
const SESSION_MS = 180 * 86_400_000;
const CHALLENGE_MS = 5 * 60_000;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

const argon2Async = promisify(argon2);
const derive = (password: string, nonce: Buffer) =>
  argon2Async('argon2id', { message: password, nonce, parallelism: 1, tagLength: 32, memory: 19_456, passes: 2 });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await derive(password, salt)).toString('base64url')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
  return timingSafeEqual(await derive(password, salt!), hash!);
}

/** Counts attempts per client and window. In memory: the API is a single process. */
function rateLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; until: number }>();
  return {
    allow(key: string, now = Date.now()): boolean {
      if (hits.size > 1000) for (const [k, h] of hits) if (h.until < now) hits.delete(k);
      const h = hits.get(key);
      if (!h || h.until < now) {
        hits.set(key, { count: 1, until: now + windowMs });
        return true;
      }
      return ++h.count <= max;
    },
    clear: (key: string) => hits.delete(key),
  };
}

/** Caddy sets X-Forwarded-For. The last entry is the one our own proxy added. */
const clientKey = (c: Context) => c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() || 'direct';

export function createAuth(db: Db, config: Config) {
  const rpID = new URL(config.publicOrigin).hostname;
  const limiter = rateLimiter(10, 15 * 60_000);
  const challenges = new Map<string, number>();

  const remember = (challenge: string) => {
    const now = Date.now();
    for (const [c, until] of challenges) if (until < now) challenges.delete(c);
    if (challenges.size > 1000) challenges.clear();
    challenges.set(challenge, now + CHALLENGE_MS);
  };
  const consume = (challenge: string) => {
    const until = challenges.get(challenge);
    challenges.delete(challenge);
    return until !== undefined && until >= Date.now();
  };

  const isAuthed = (c: Context): boolean => {
    const token = getCookie(c, COOKIE);
    if (!token) return false;
    const row = db.select().from(session).where(eq(session.tokenHash, sha256(token))).get();
    return row !== undefined && row.expiresAt > Date.now();
  };

  const startSession = (c: Context) => {
    const now = Date.now();
    const token = newToken();
    db.delete(session).where(lt(session.expiresAt, now)).run();
    db.insert(session).values({ tokenHash: sha256(token), createdAt: now, expiresAt: now + SESSION_MS }).run();
    setCookie(c, COOKIE, token, {
      httpOnly: true, secure: config.secureCookies, sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000,
    });
  };

  const requireAuth: MiddlewareHandler = async (c, next) => {
    if (!isAuthed(c)) return c.json({ error: 'Not signed in' }, 401);
    await next();
  };

  const limited: MiddlewareHandler = async (c, next) => {
    if (!limiter.allow(clientKey(c))) return c.json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);
    await next();
  };

  const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(200);
  const app = new Hono();

  app.get('/status', (c) => c.json({
    needsSetup: db.select().from(user).get() === undefined,
    signedIn: isAuthed(c),
  }));

  app.post('/setup', limited, async (c) => {
    const body = z.object({ token: z.string(), password: passwordSchema }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]!.message }, 400);
    if (!config.setupToken) return c.json({ error: 'SETUP_TOKEN is not configured on the server' }, 403);
    if (!sameText(body.data.token, config.setupToken)) return c.json({ error: 'Wrong setup code' }, 403);
    const passwordHash = await hashPassword(body.data.password);
    const created = db.insert(user).values({ id: 1, passwordHash, createdAt: Date.now() }).onConflictDoNothing().run();
    if (created.changes === 0) return c.json({ error: 'Already set up' }, 409);
    startSession(c);
    return c.json({ ok: true });
  });

  app.post('/login', limited, async (c) => {
    const body = z.object({ password: z.string().max(200) }).safeParse(await c.req.json().catch(() => null));
    const row = db.select().from(user).get();
    if (!body.success || !row || !(await verifyPassword(body.data.password, row.passwordHash))) {
      return c.json({ error: 'Wrong password' }, 401);
    }
    limiter.clear(clientKey(c));
    startSession(c);
    return c.json({ ok: true });
  });

  app.post('/logout', (c) => {
    const token = getCookie(c, COOKIE);
    if (token) db.delete(session).where(eq(session.tokenHash, sha256(token))).run();
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.post('/passkey/register/options', requireAuth, async (c) => {
    const options = await generateRegistrationOptions({
      rpName: 'Tend', rpID, userName: 'Tend', userDisplayName: 'Tend',
      excludeCredentials: db.select().from(passkey).all().map((p) => ({ id: p.id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    remember(options.challenge);
    return c.json(options);
  });

  app.post('/passkey/register/verify', requireAuth, async (c) => {
    const response = await c.req.json<RegistrationResponseJSON>();
    const result = await verifyRegistrationResponse({
      response, expectedChallenge: consume, expectedOrigin: config.publicOrigin, expectedRPID: rpID,
    }).catch(() => null);
    if (!result?.verified) return c.json({ error: 'Passkey could not be verified' }, 400);
    const { credential } = result.registrationInfo;
    db.insert(passkey).values({
      id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter, transports: credential.transports ?? null, createdAt: Date.now(),
    }).run();
    return c.json({ ok: true });
  });

  app.post('/passkey/login/options', limited, async (c) => {
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    remember(options.challenge);
    return c.json(options);
  });

  app.post('/passkey/login/verify', limited, async (c) => {
    const response = await c.req.json<AuthenticationResponseJSON>().catch(() => null);
    const stored = typeof response?.id === 'string'
      ? db.select().from(passkey).where(eq(passkey.id, response.id)).get() : undefined;
    const result = response && stored && await verifyAuthenticationResponse({
      response, expectedChallenge: consume, expectedOrigin: config.publicOrigin, expectedRPID: rpID,
      credential: { id: stored.id, publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')), counter: stored.counter },
    }).catch(() => null);
    if (!stored || !result?.verified) return c.json({ error: 'Passkey not accepted' }, 401);
    db.update(passkey).set({ counter: result.authenticationInfo.newCounter }).where(eq(passkey.id, stored.id)).run();
    limiter.clear(clientKey(c));
    startSession(c);
    return c.json({ ok: true });
  });

  return { app, requireAuth };
}
