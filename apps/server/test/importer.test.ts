import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { ImportError, importRecipe, isPublicAddress, parseRecipePage } from '../src/importer.ts';

const page = (json: unknown, before = '') => `<html><head>${before}<script type="application/ld+json">${typeof json === 'string' ? json : JSON.stringify(json)}</script></head></html>`;
const recipe = {
  '@type': 'Recipe', name: 'Pannkakor &amp; sylt', recipeYield: ['4', '4 portioner'], prepTime: 'PT10M', totalTime: 'PT1H',
  recipeCategory: 'Middag,Barn', recipeIngredient: ['3 dl vetemj&ouml;l', ' 6 dl  mjölk '],
  recipeInstructions: [{ '@type': 'HowToStep', text: '<p>Vispa ihop.</p><p>Stek.</p>' }],
};

describe('reading recipe pages', () => {
  it('reads schema.org data', () => {
    expect(parseRecipePage(page(recipe), 'https://x.se/a')).toEqual({
      title: 'Pannkakor & sylt', sourceUrl: 'https://x.se/a', servings: 4, prepMin: 10, cookMin: 50, tags: ['middag', 'barn'],
      ingredients: ['3 dl vetemjöl', '6 dl mjölk'], steps: ['Vispa ihop.', 'Stek.'],
    });
  });
  it('finds it in a graph, after other or broken data', () => {
    const other = '<script type="application/ld+json">{oops</script><script type="application/ld+json">{"@type":"WebSite"}</script>';
    const graph = { '@graph': [{ '@type': 'WebPage' }, { ...recipe, '@type': ['Recipe', 'NewsArticle'] }] };
    expect(parseRecipePage(page(graph, other), 'https://x.se')?.title).toBe('Pannkakor & sylt');
  });
  it('accepts an escaped script type', () => {
    expect(parseRecipePage(page(recipe).replace('ld+json', 'ld&#x2B;json'), 'https://x.se')?.servings).toBe(4);
  });
  it('reads sections, plain text and raw line breaks', () => {
    const sections = [{ '@type': 'HowToSection', name: 'Sauce', itemListElement: [{ text: 'Stir' }, { text: 'Boil' }] }, 'Serve'];
    expect(parseRecipePage(page({ ...recipe, recipeInstructions: sections }), 'https://x.se')?.steps).toEqual(['Sauce: Stir', 'Boil', 'Serve']);
    expect(parseRecipePage(page('{"@type":"Recipe","name":"A","recipeIngredient":["1 egg"],"recipeInstructions":"1. Mix\\n2. Bake\n"}'), 'https://x.se')?.steps)
      .toEqual(['Mix', 'Bake']);
  });
  it('gives up on pages without a recipe', () => {
    expect(parseRecipePage('<html></html>', 'https://x.se')).toBeNull();
    expect(parseRecipePage(page({ '@type': 'Recipe', name: 'Empty' }), 'https://x.se')).toBeNull();
  });
});

describe('fetching', () => {
  let close = () => {};
  afterEach(() => close());
  const serve = async (listener: RequestListener) => {
    const server = createServer(listener).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    close = () => { server.closeAllConnections(); server.close(); };
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  it('follows redirects and unpacks', async () => {
    const url = await serve((req, res) => {
      if (req.url === '/old') res.writeHead(301, { location: '/new' }).end();
      else res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' }).end(gzipSync(page(recipe)));
    });
    expect((await importRecipe(`${url}/old`, { allowPrivate: true })).title).toBe('Pannkakor & sylt');
  });
  it('explains what went wrong', async () => {
    const url = await serve((req, res) => {
      if (req.url === '/loop') res.writeHead(302, { location: '/loop' }).end();
      else if (req.url === '/bomb') res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(20 * 1024 * 1024)));
      else res.writeHead(req.url === '/403' ? 403 : 200).end('<html></html>');
    });
    const fail = (path: string) => importRecipe(url + path, { allowPrivate: true });
    await expect(fail('/403')).rejects.toThrow('refused');
    await expect(fail('/none')).rejects.toThrow('No recipe found');
    await expect(fail('/loop')).rejects.toThrow('redirects too often');
    await expect(fail('/bomb')).rejects.toThrow(ImportError);
  });
  it('never connects to private addresses', async () => {
    let hits = 0;
    const url = await serve((_, res) => { hits++; res.end(); });
    const port = new URL(url).port;
    for (const u of [url, `http://localhost:${port}`, 'http://localhost', 'http://127.0.0.1', 'http://2130706433', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'http://169.254.169.254', 'http://10.0.0.1', 'https://example.com:8443']) {
      await expect(importRecipe(u), u).rejects.toThrow('only import from public');
    }
    expect(hits).toBe(0);
    expect(['8.8.8.8', '2606:4700::1111'].map(isPublicAddress)).toEqual([true, true]);
    expect(['192.168.1.1', '172.20.0.2', '100.64.1.1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '2002:a00:1::', '64:ff9b::a00:1'].filter(isPublicAddress)).toEqual([]);
  });
});
