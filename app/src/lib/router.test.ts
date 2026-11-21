import { describe, expect, it } from 'vitest';
import vercel from '../../vercel.json' with { type: 'json' };
import { CANARY_KEY_ID } from './constants';
import { normalizedUrl, parseRoute, PATHS } from './router';

describe('router', () => {
  it('maps every path to its page, whatever the case, a trailing slash or /index.html', () => {
    for (const [page, path] of Object.entries(PATHS)) {
      expect(parseRoute(path), path).toBe(page);
      expect(parseRoute(path.toUpperCase()), path).toBe(page);
      if (path !== '/') {
        expect(parseRoute(`${path}/`), path).toBe(page);
        expect(parseRoute(`${path}/index.html`), path).toBe(page);
      }
    }
  });

  it('keeps /qday, so old links to the page still work', () => expect(PATHS.qday).toBe('/qday'));

  it('sends an unknown path to the not-found page', () => expect(parseRoute('/q-day')).toBe('notFound'));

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
