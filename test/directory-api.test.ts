import { afterEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { lookupDirectory, parseDetailPage, parseSearchPage } from '../src/lib/directory';
import { organizationPageFor, searchPageFor } from './fixtures/directory-mock';

const originalFetch = globalThis.fetch;
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html' } });

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('directory.disclose.io public pages', () => {
  test('reads the live Google search row and organization page, and never shows its off-domain security.txt', async () => {
    // Trimmed from the live pages on 2026-12-01.
    const search = await readFile(path.join(import.meta.dir, 'fixtures/directory-google-search.html'), 'utf8');
    const detail = await readFile(path.join(import.meta.dir, 'fixtures/directory-google-detail.html'), 'utf8');
    globalThis.fetch = (async (input) => html(new URL(String(input)).pathname.startsWith('/o/') ? detail : search)) as typeof fetch;

    const program = (await lookupDirectory('google.com')).program;
    expect(program).toMatchObject({
      slug: 'vrp-9c4f21',
      programName: 'Google',
      policyUrl: 'https://g.co/vrp',
      contactEmail: 'security@google.com',
      safeHarbor: 'None',
      offersBounty: true,
      maturityRank: 3,
      maturityLevel: 'Partial Safe Harbor',
      maturityScore: 69.9,
      directoryUrl: 'https://directory.disclose.io/o/vrp-9c4f21',
    });
    // The directory lists Google's security.txt at 2cool2.be. It is never shown as Google's.
    expect(program?.securityTxtUrl).toBeUndefined();
  });

  test('maps a search row and organization page into a program snapshot', async () => {
    const requests: URL[] = [];
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.startsWith('/o/')) return html(organizationPageFor(decodeURIComponent(url.pathname.slice(3))) ?? '', 200);
      return html(searchPageFor(url.searchParams.get('q') ?? ''));
    }) as typeof fetch;

    const result = await lookupDirectory('level5-example.test');

    expect(result).toMatchObject({
      matched: true,
      candidatesConsidered: 1,
      program: {
        slug: 'level5-example-test',
        policyUrl: 'https://level5-example.test/security',
        contactEmail: 'security@level5-example.test',
        securityTxtUrl: 'https://level5-example.test/.well-known/security.txt',
        safeHarbor: 'Full',
        offersBounty: true,
        maturityRank: 5,
        maturityLevel: 'Level 5',
        maturityScore: 95,
        directoryUrl: 'https://directory.disclose.io/o/level5-example-test',
      },
    });
    expect(requests.every((url) => url.hostname === 'directory.disclose.io')).toBe(true);
    expect(requests.filter((url) => url.pathname === '/').map((url) => url.searchParams.get('q')).sort()).toEqual(['level5 example', 'level5-example.test']);
    expect(requests.some((url) => url.pathname === '/o/level5-example-test')).toBe(true);
  });

  test('a page that is not a results page is an error, not a negative verdict', async () => {
    globalThis.fetch = (async () => html('<html><body>Something went wrong</body></html>')) as unknown as typeof fetch;
    await expect(lookupDirectory('example.test')).rejects.toThrow('directory check unavailable');
    expect(() => parseSearchPage('<html></html>')).toThrow('no results table');
    expect(() => parseDetailPage('<html></html>')).toThrow('no policy details');
  });

  test('offline and HTTP failures are errors, not a negative verdict', async () => {
    globalThis.fetch = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    await expect(lookupDirectory('example.test')).rejects.toThrow('offline');
    globalThis.fetch = (async () => html('', 503)) as unknown as typeof fetch;
    await expect(lookupDirectory('example.test')).rejects.toThrow('503');
  });

  test('"No organizations found." is a genuine unmatched result', async () => {
    globalThis.fetch = (async () => html(searchPageFor('nothing-here.test'))) as unknown as typeof fetch;
    expect(await lookupDirectory('nothing-here.test')).toEqual({ matched: false, candidatesConsidered: 0 });
  });

  test('uses a successful search even if the other search fails', async () => {
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('q') === 'vdp-only-example.test') return html('', 503);
      if (url.pathname.startsWith('/o/')) return html(organizationPageFor(decodeURIComponent(url.pathname.slice(3))) ?? '');
      return html(searchPageFor('vdp-only-example.test'));
    }) as typeof fetch;
    expect((await lookupDirectory('vdp-only-example.test')).matched).toBe(true);
  });

  test('an organization page that fails still leaves the search row usable', async () => {
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith('/o/')) return html('', 500);
      return html(searchPageFor('vdp-only-example.test'));
    }) as typeof fetch;
    const result = await lookupDirectory('vdp-only-example.test');
    expect(result.matched).toBe(true);
    expect(result.program?.safeHarbor).toBeUndefined();
  });

  test('a bounty signal the directory has not set stays unknown, never "no"', () => {
    const page = (state: string) => `<div class="pol-grid-label">Contact</div><div class="pol-grid-value">x</div><li data-maturity-attr="offers_bounty" data-maturity-state="${state}"></li>`;
    expect(parseDetailPage(page('guessed')).offersBounty).toBe(true);
    expect(parseDetailPage(page('absent')).offersBounty).toBe(false);
    expect(parseDetailPage(page('not_set')).offersBounty).toBeUndefined();
    expect(parseDetailPage('<div class="pol-grid-label">Contact</div><div class="pol-grid-value">x</div>').offersBounty).toBeUndefined();
  });

  test('does not treat an incomplete empty search as a negative verdict', async () => {
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.get('q') === 'example.test') return html('', 503);
      return html(searchPageFor('nothing'));
    }) as typeof fetch;
    await expect(lookupDirectory('example.test')).rejects.toThrow('a directory search failed');
  });

  test('the manifest reaches only the directory and lookup, with no header rewriting', async () => {
    const root = path.resolve(import.meta.dir, '..');
    const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
    expect(manifest.host_permissions).toEqual(['https://lookup.disclose.io/*', 'https://directory.disclose.io/*']);
    expect(manifest.permissions).not.toContain('declarativeNetRequestWithHostAccess');
    expect(manifest.declarative_net_request).toBeUndefined();
  });
});
