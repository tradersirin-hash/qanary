import { describe, expect, it } from 'vitest';
import { KEYS, t } from './copy';
import { PATHS } from './lib/router';
import { NAV, PAGE_META } from './pages';

describe('pages', () => {
  it('links every page once from the header, in order', () =>
    expect(NAV.map((n) => n.page)).toEqual(['home', 'readiness', 'how', 'vault', 'bounty', 'qday', 'roadmap']));

  it('names the Readiness page in the header and its document title', () => {
    expect(t('navReadiness')).toBe('Readiness');
    expect(PAGE_META.readiness).toEqual({ heading: 'readiness-title', title: 'censusTitle' });
  });

  it('lists /qday in the header as the PQ migration status', () => expect(t('navQday')).toBe('PQ migration'));

  it('covers every path', () => expect(new Set(NAV.map((n) => n.page))).toEqual(new Set(Object.keys(PATHS))));

  it('gives every route an h1 id and a title', () => {
    expect(Object.keys(PAGE_META).sort()).toEqual([...Object.keys(PATHS), 'notFound'].sort());
    for (const meta of Object.values(PAGE_META)) {
      expect(meta.heading).toMatch(/^[a-z]+-title$/);
      expect(KEYS).toContain(meta.title);
    }
  });
});
