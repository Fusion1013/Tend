import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import type { RecipeDraft } from '@tend/schema';

/** The message is shown to the user. */
export class ImportError extends Error {}

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 5;

// The server fetches addresses it is given, so it must never reach your other services through them.
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
// Tunnels and translations inside the public range can carry a private IPv4 address
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  return family === 6 && publicV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

const NOT_ALLOWED = 'Tend can only import from public websites';
/** Checks the address that is really connected to, so a name can't change its answer after the check. */
const safeLookup: LookupFunction = (host, options, callback) => {
  dnsLookup(host, { ...options, all: true }, (err, found) => {
    if (err) return callback(err, '', 0);
    const ok = found.filter((a) => isPublicAddress(a.address));
    if (ok.length === 0) return callback(new ImportError(NOT_ALLOWED), '', 0);
    if (options.all) return callback(null, ok);
    callback(null, ok[0]!.address, ok[0]!.family);
  });
};

function open(url: URL, signal: AbortSignal, allowPrivate: boolean): Promise<IncomingMessage> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ImportError(NOT_ALLOWED);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivate && (url.port !== '' || (isIP(host) !== 0 && !isPublicAddress(host)))) throw new ImportError(NOT_ALLOWED);
  return new Promise((resolve, reject) => {
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = request(url, {
      signal, agent: false, ...(allowPrivate ? {} : { lookup: safeLookup }),
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; RecipeImport/1.0)', accept: 'text/html,application/xhtml+xml',
        'accept-language': 'sv,en;q=0.8', 'accept-encoding': 'gzip, br, deflate',
      },
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

async function readBody(res: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new ImportError('That page is too large to import');
    chunks.push(chunk);
  }
  let body = Buffer.concat(chunks);
  const encoding = res.headers['content-encoding'];
  const options = { maxOutputLength: MAX_BYTES };
  if (encoding === 'gzip') body = gunzipSync(body, options);
  else if (encoding === 'br') body = brotliDecompressSync(body, options);
  else if (encoding === 'deflate') body = inflateSync(body, options);
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers['content-type'] ?? '')?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(body); } catch { return body.toString('utf8'); }
}

/** `allowPrivate` exists for the tests, which serve pages from this computer. */
export async function importRecipe(address: string, { allowPrivate = false } = {}): Promise<RecipeDraft> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(address);
  try {
    for (let i = 0; ; i++) {
      const res = await open(url, signal, allowPrivate);
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        if (i >= MAX_REDIRECTS) throw new ImportError('That page redirects too often');
        url = new URL(res.headers.location, url);
        continue;
      }
      if (status !== 200) {
        res.destroy();
        throw new ImportError(status === 404 ? "That page doesn't exist" : `The site refused the import (${status}). You can copy the recipe in by hand`);
      }
      const draft = parseRecipePage(await readBody(res), address);
      if (!draft) throw new ImportError("No recipe found on that page. You can copy it in by hand");
      return draft;
    }
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (signal.aborted) throw new ImportError('That site took too long to answer');
    console.error('Recipe import failed:', e instanceof Error ? e.message : e);
    throw new ImportError("Couldn't read that page");
  }
}

// --- schema.org/Recipe ---
type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', ndash: '–', mdash: '—', frac12: '½', frac14: '¼', frac34: '¾',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', times: '×', shy: '',
  aring: 'å', auml: 'ä', ouml: 'ö', Aring: 'Å', Auml: 'Ä', Ouml: 'Ö', eacute: 'é', egrave: 'è', ecirc: 'ê', uuml: 'ü', ccedil: 'ç', ntilde: 'ñ',
};
const decode = (s: string): string => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) => {
  if (name) return ENTITIES[name] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
/** Plain text. Block elements become line breaks. Decoded twice, since many sites escape twice. */
const lines = (v: unknown): string[] => (typeof v !== 'string' && typeof v !== 'number' ? [] :
  decode(decode(String(v))).replace(/<(?:br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '')
    .split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean));
const text = (v: unknown): string => lines(v).join(' ');

function findRecipe(v: unknown, depth = 0): Json | null {
  if (depth > 6) return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const found = findRecipe(x, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(v)) return null;
  if (list(v['@type']).some((t) => /(?:^|\/)Recipe$/.test(String(t)))) return v;
  return findRecipe(v['@graph'], depth + 1) ?? findRecipe(v.mainEntity, depth + 1) ?? findRecipe(v.mainEntityOfPage, depth + 1);
}

function readSteps(v: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  return list(v).flatMap((s) => {
    if (!isObject(s)) return lines(s);
    if (s.itemListElement !== undefined) {
      const inner = readSteps(s.itemListElement, depth + 1);
      return s['@type'] === 'HowToSection' && text(s.name) && inner.length > 0 ? [`${text(s.name).replace(/:$/, '')}: ${inner[0]}`, ...inner.slice(1)] : inner;
    }
    return lines(s.text ?? s.description ?? s.name);
  });
}

/** PT1H30M -> 90 */
function minutes(v: unknown): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(typeof v === 'string' ? v.trim() : '');
  if (!m) return null;
  const total = Math.round(Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60);
  return total > 0 && total <= 10_000 ? total : null;
}

export function parseRecipePage(html: string, sourceUrl: string): RecipeDraft | null {
  let recipe: Json | null = null;
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld(?:\+|&#x2b;|&#43;)json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const source = m[1]!.replace(/^\s*(?:<!--|\/\/<!\[CDATA\[)|(?:-->|\/\/\]\]>)\s*$/g, '');
    let data: unknown;
    try { data = JSON.parse(source); } catch {
      // Raw line breaks inside strings are a common mistake
      try { data = JSON.parse(source.replace(/[\u0000-\u001f]+/g, ' ')); } catch { continue; }
    }
    recipe = findRecipe(data);
    if (recipe) break;
  }
  if (!recipe) return null;
  const ingredients = list(recipe.recipeIngredient ?? recipe.ingredients).map(text).filter(Boolean);
  const steps = readSteps(recipe.recipeInstructions);
  const title = text(recipe.name) || text(recipe.headline);
  if (!title || (ingredients.length === 0 && steps.length === 0)) return null;

  const servings = list(recipe.recipeYield ?? recipe.yield).map((y) => Number(/\d+/.exec(text(y))?.[0])).find((n) => n > 0 && n <= 100);
  const prepMin = minutes(recipe.prepTime);
  const cookMin = minutes(recipe.cookTime);
  const total = minutes(recipe.totalTime);
  const tags = list(recipe.recipeCategory).flatMap((c) => text(c).split(',')).map((t) => t.trim().toLowerCase()).filter((t) => t && t.length <= 40);
  return {
    title: title.slice(0, 200), sourceUrl, servings: servings ?? null, prepMin,
    cookMin: cookMin ?? (total !== null ? Math.max(0, total - (prepMin ?? 0)) || null : null),
    tags: [...new Set(tags)].slice(0, 5),
    ingredients: ingredients.slice(0, 100).map((l) => l.slice(0, 300)),
    steps: steps.map((s) => s.replace(/^\d+[.)]\s+/, '').slice(0, 3000)).filter(Boolean).slice(0, 60),
  };
}
