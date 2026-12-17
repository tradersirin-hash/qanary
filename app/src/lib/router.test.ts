import { afterEach, describe, expect, it, vi } from 'vitest';
import vercel from '../../vercel.json' with { type: 'json' };
import { ATLAS } from '../data/atlas';
import { ISSUES } from '../data/weekly';
import { CANARY_KEY_ID } from './constants';
import { addressHash } from './scanLink';
import { issuePath, navigate, normalizedUrl, parsePlace, parseRoute, PATHS, pathOf, protocolPath, sectionId, showSection } from './router';

describe('router', () => {
  it('maps every path to its page, whatever the case, a trailing slash, /index.html or .html', () => {
    for (const [page, path] of Object.entries(PATHS)) {
      expect(parseRoute(path), path).toBe(page);
      expect(parseRoute(path.toUpperCase()), path).toBe(page);
      if (path !== '/') {
        expect(parseRoute(`${path}/`), path).toBe(page);
        expect(parseRoute(`${path}/index.html`), path).toBe(page);
        expect(parseRoute(`${path}.html`), path).toBe(page);
        expect(normalizedUrl(`${path}.html`, '?x=1', '#a-section'), path).toBe(`${path}?x=1#a-section`);
      }
    }
  });

  it('has one path per protocol of the Atlas and per issue of the Weekly, whatever the case, a trailing slash or index.html', () => {
    const places = [...ATLAS.protocols.map((p) => ['protocol', p.slug, protocolPath(p.slug)]), ...ISSUES.map((i) => ['weekly', i.slug, issuePath(i.slug)])];
    for (const [route, slug, path] of places) {
      for (const way of [path, path.toUpperCase(), `${path}/`, `${path}/index.html`]) expect(parsePlace(way), way).toEqual({ route, slug });
      expect(pathOf(parsePlace(path))).toBe(path);
      expect(normalizedUrl(`${path}/index.html`, '?x=1', '#protocol-map')).toBe(`${path}?x=1#protocol-map`);
      expect(normalizedUrl(path, `?a=${CANARY_KEY_ID}`, `#a=${CANARY_KEY_ID}`)).toBe(path);
    }
    expect(parsePlace('/weekly')).toEqual({ route: 'weekly', slug: null });
    expect(pathOf(parsePlace('/nowhere'))).toBeNull();
  });

  it('sends a protocol and an issue it does not have to the not-found page', () => {
    for (const path of ['/protocol', '/protocol/', '/protocol/nobody', '/protocol/jupiter/x', '/weekly/1999-01-01', '/atlas/jupiter', '/protocol/constructor', '/protocol/__proto__']) expect(parseRoute(path), path).toBe('notFound');
  });

  it('keeps /qday, so old links to the page still work', () => expect(PATHS.qday).toBe('/qday'));

  it('sends an unknown path to the not-found page', () => {
    for (const path of ['/q-day', '/q-day.html', '/.html', '/atlas.htm']) expect(parseRoute(path), path).toBe('notFound');
  });

  it('drops a scanned address from every page but the scanner', () => {
    for (const [page, path] of Object.entries(PATHS)) {
      if (page !== 'home') expect(normalizedUrl(path, `?a=${CANARY_KEY_ID}`, `#a=${CANARY_KEY_ID}`), path).toBe(path);
    }
  });

  it('needs no vercel.json change for a new page: its SPA rewrite catches every page path', () => {
    const rewrite = vercel.rewrites.find((r) => r.destination === '/index.html')!;
    const re = new RegExp(`^${rewrite.source}$`);
    for (const path of Object.values(PATHS)) expect(re.test(path), path).toBe(true);
    expect(re.test('/assets/index.js')).toBe(false);
    expect(re.test('/api/scan-count')).toBe(false);
  });
});

/** A window and document just big enough for navigate() and showSection(): a URL, a history and a few elements. */
function fakeBrowser(url: string) {
  const u = new URL(url, 'https://qanary.xyz');
  const location = { pathname: u.pathname, search: u.search, hash: u.hash };
  const setUrl = (to: string) => {
    const n = new URL(to, 'https://qanary.xyz');
    Object.assign(location, { pathname: n.pathname, search: n.search, hash: n.hash });
  };
  const calls: string[] = [];
  const el = (id: string, attrs: Record<string, string> = {}, hidden = false) => ({
    id,
    closest: (selector: string) => (selector === '[hidden]' && hidden ? {} : null),
    getAttribute: (name: string) => attrs[name] ?? null,
    scrollIntoView: () => calls.push(`scroll ${id}`),
    focus: () => calls.push(`focus ${id}`),
  });
  const elements: Record<string, ReturnType<typeof el>> = {
    'how-we-know': el('how-we-know', { 'aria-labelledby': 'know-title' }),
    'know-title': el('know-title'),
    entry: Object.assign(el('entry', { 'aria-labelledby': 'entry-name' }), { tagName: 'DETAILS', open: false }),
    'entry-name': el('entry-name'),
    filtered: el('filtered', { 'aria-labelledby': 'entry-name' }, true),
  };
  vi.stubGlobal('window', {
    location,
    history: { pushState: (_: unknown, __: string, to: string) => setUrl(to), replaceState: (_: unknown, __: string, to: string) => setUrl(to) },
    scrollTo: () => calls.push('scroll top'),
  });
  vi.stubGlobal('document', { getElementById: (id: string) => elements[id] ?? null });
  return { location, calls, elements };
}

describe('links to a section of a page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a section id from a fragment, but never from a scan link', () => {
    expect(sectionId('#how-we-know')).toBe('how-we-know');
    expect(sectionId('')).toBeNull();
    expect(sectionId('#')).toBeNull();
    expect(sectionId(addressHash(CANARY_KEY_ID))).toBeNull();
    expect(sectionId('#a=')).toBeNull();
  });

  it('opens another page with the fragment in the URL, on the right page', () => {
    const b = fakeBrowser('/readiness');
    navigate(`${PATHS.how}#how-we-know`);
    expect(b.location).toEqual({ pathname: '/how', search: '', hash: '#how-we-know' });
    expect(parseRoute(b.location.pathname)).toBe('how');
  });

  it('scrolls to the section and focuses its heading, not the top of the page', () => {
    const b = fakeBrowser('/how');
    expect(showSection('#how-we-know')).toBe(true);
    expect(b.calls).toEqual(['scroll how-we-know', 'focus know-title']);
  });

  it('opens another protocol as a new page, and the one already shown at its top', () => {
    const b = fakeBrowser('/protocol/jupiter');
    const pushed: string[] = [];
    window.history.pushState = (_: unknown, __: string, to?: string | URL | null) => void pushed.push(String(to));
    navigate(protocolPath('jupiter'));
    expect(pushed).toEqual([]);
    expect(b.calls).toEqual(['scroll top']);
    navigate(protocolPath('orca'));
    expect(pushed).toEqual(['/protocol/orca']);
  });

  it('on the page already shown, goes to the section instead of the top', () => {
    const b = fakeBrowser('/how');
    navigate(`${PATHS.how}#how-we-know`);
    expect(b.location.hash).toBe('#how-we-know');
    expect(b.calls).toEqual(['scroll how-we-know', 'focus know-title']);
  });

  it('opens a closed entry before it scrolls there, and leaves other sections alone', () => {
    const b = fakeBrowser('/atlas');
    expect(showSection('#entry')).toBe(true);
    expect(b.elements.entry).toHaveProperty('open', true);
    expect(b.calls).toEqual(['scroll entry', 'focus entry-name']);
    showSection('#how-we-know');
    expect(b.elements['how-we-know']).not.toHaveProperty('open');
  });

  it('finds no section in one that is hidden, so the page falls back to its title', () => {
    const b = fakeBrowser('/atlas');
    expect(showSection('#filtered')).toBe(false);
    expect(b.calls).toEqual([]);
  });

  it('falls back to the top when the fragment names no section, and keeps a scan link on the scanner page', () => {
    const b = fakeBrowser(`/${addressHash(CANARY_KEY_ID)}`);
    expect(showSection('#nothing-here')).toBe(false);
    navigate(PATHS.home);
    expect(b.calls).toEqual(['scroll top']);
    expect(b.location.hash).toBe(addressHash(CANARY_KEY_ID));
  });
});
