import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import appSource from './App.tsx?raw';
import { Atlas } from './components/Atlas';
import { Developers } from './components/Developers';
import { HowItWorks } from './components/HowItWorks';
import { Keys } from './components/Keys';
import { NotFound } from './components/NotFound';
import { QdayPage } from './components/PqStatus';
import { ProtocolPage } from './components/ProtocolPage';
import { Readiness } from './components/Readiness';
import { Roadmap } from './components/Roadmap';
import { Watch } from './components/Watch';
import { Weekly } from './components/Weekly';
import { KEYS, t, type Key } from './copy';
import { ISSUES } from './data/weekly';
import { PATHS, type Route } from './lib/router';
import { NAV, PAGE_META, pageTitle } from './pages';
import { escapeRe, textOf } from './testText';

describe('pages', () => {
  it('links every page once from the header, in order', () =>
    expect(NAV.map((n) => n.page)).toEqual(['home', 'atlas', 'keys', 'readiness', 'qday', 'watch', 'weekly', 'how', 'developers', 'vault', 'bounty', 'roadmap']));

  it('keeps the main pages in the header and puts the others in its More menu', () =>
    expect(NAV.filter((n) => n.more).map((n) => n.page)).toEqual(['weekly', 'how', 'developers', 'vault', 'bounty', 'roadmap']));

  it('names the Readiness page in the header and its document title', () => {
    expect(t('navReadiness')).toBe('Readiness');
    expect(PAGE_META.readiness).toEqual({ heading: 'readiness-title', title: 'censusTitle' });
  });

  it('lists /qday in the header as the PQ migration status', () => expect(t('navQday')).toBe('PQ migration'));

  it('covers every path', () => expect(new Set(NAV.map((n) => n.page))).toEqual(new Set(Object.keys(PATHS))));

  it('gives every route an h1 id and a title', () => {
    expect(Object.keys(PAGE_META).sort()).toEqual([...Object.keys(PATHS), 'protocol', 'notFound'].sort());
    for (const meta of Object.values(PAGE_META)) {
      expect(meta.heading).toMatch(/^[a-z]+-title$/);
      expect(KEYS).toContain(meta.title);
    }
  });

  it('names the protocol and the issue in the title of their pages', () => {
    expect(pageTitle({ route: 'home', slug: null })).toBe(t('pageTitleHome'));
    expect(pageTitle({ route: 'atlas', slug: null })).toBe('Shared control on Solana · Qanary');
    expect(pageTitle({ route: 'protocol', slug: 'jupiter' })).toBe('Jupiter: who can upgrade its programs · Qanary');
    expect(pageTitle({ route: 'weekly', slug: null })).toBe('Qanary Weekly · Qanary');
    expect(pageTitle({ route: 'weekly', slug: ISSUES.at(-1)!.slug })).toMatch(/^Qanary Weekly 1, \d+ \w+ 202\d · Qanary$/);
  });
});

// App cannot be mounted here (no DOM), so its source is read instead: each route's markup is what App passes to
// page('<route>', ...), up to the next page or the end of <main>.
const APP = appSource.replace(/\r\n/g, '\n');
const PAGE_CALLS = [...APP.matchAll(/\{page\(\s*'(\w+)',([\s\S]*?)(?=\{page\(|<\/main>)/g)].map((m) => [m[1], m[2].trim()] as const);
const SLICE = Object.fromEntries(PAGE_CALLS) as Record<string, string>;

/** The routes App renders as one component, the component, and a line that page shows and no other page does. */
const COMPONENT_PAGES: Partial<Record<Route, { name: string; render: () => ReactElement; marker: Key }>> = {
  atlas: { name: 'Atlas', render: () => <Atlas />, marker: 'atlasSharedTitle' },
  keys: { name: 'Keys', render: () => <Keys />, marker: 'keysListTitle' },
  protocol: { name: 'ProtocolPage', render: () => <ProtocolPage slug="jupiter" />, marker: 'protocolUpgradesTitle' },
  readiness: { name: 'Readiness', render: () => <Readiness />, marker: 'censusHashLabel' },
  how: { name: 'HowItWorks', render: () => <HowItWorks />, marker: 'knowSub' },
  qday: { name: 'QdayPage', render: () => <QdayPage />, marker: 'pqGapTitle' },
  watch: { name: 'Watch', render: () => <Watch />, marker: 'listSub' },
  weekly: { name: 'Weekly', render: () => <Weekly />, marker: 'weeklySharedTitle' },
  roadmap: { name: 'Roadmap', render: () => <Roadmap />, marker: 'fundingTitle' },
  developers: { name: 'Developers', render: () => <Developers />, marker: 'devQuickTitle' },
  notFound: { name: 'NotFound', render: () => <NotFound />, marker: 'notFoundLink' },
};

describe('routes to pages', () => {
  it('renders every route in App exactly once', () => {
    expect(PAGE_CALLS.map(([route]) => route).sort()).toEqual(Object.keys(PAGE_META).sort());
  });

  it('keeps a page mounted once it was opened, so a scan, an open vault and a filter survive a visit to another page', () => {
    expect(APP).toMatch(/const page = \(r: Route, node: ReactNode\) =>\n\s+visited\.has\(r\) \|\| r === route \? \(\n\s+<div key=\{r\} hidden=\{r !== route\}>\n/);
    expect(APP).toContain('if (!visited.has(route)) setVisited(new Set(visited).add(route));');
  });

  it('renders each component page, and that page has the h1 App focuses after a client-side page change', () => {
    for (const [route, page] of Object.entries(COMPONENT_PAGES)) {
      expect(SLICE[route], route).toBe(`<${page.name} />)}`);
      const html = renderToStaticMarkup(page.render());
      expect(html, route).toMatch(new RegExp(`<h1 id="${escapeRe(PAGE_META[route as Route].heading)}" tabindex="-1"`));
    }
  });

  it('shows each page its own content and not that of another page', () => {
    const pages = Object.entries(COMPONENT_PAGES);
    for (const [route, page] of pages) {
      const text = textOf(renderToStaticMarkup(page.render()));
      expect(text, route).toContain(t(page.marker));
      for (const [other, o] of pages) if (other !== route) expect(text, `${t(o.marker)} on ${route}`).not.toContain(t(o.marker));
    }
  });

  it('gives each page written inline in App (scanner, vault, bounty) its h1 id', () => {
    for (const route of Object.keys(PAGE_META).filter((r) => !(r in COMPONENT_PAGES))) {
      const heading = PAGE_META[route as Route].heading;
      // Either the h1 itself, or a Section, whose h1 id is the Section id plus "-title".
      expect(SLICE[route], route).toMatch(new RegExp(`id="${heading}"|<Section\\s+id="${heading.replace(/-title$/, '')}"`));
      expect(SLICE[route], route).not.toMatch(/<(Atlas|Keys|ProtocolPage|Weekly|PqStatus|Readiness|HowItWorks|Roadmap|QdayPage|Watch|NotFound|Developers)\b/);
    }
  });
});
