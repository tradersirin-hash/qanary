import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import { normalizedUrl } from './router';
import { addressFromUrl, addressHash, addressOnHashChange, hasAddress, onScannerOpen, urlWithAddress } from './scanLink';

const SOL = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const EVM = '0x0000000000000000000000000000000000000001';

describe('scan links keep the address in the fragment', () => {
  it('writes the address after # and drops an older ?a=', () => {
    expect(urlWithAddress('/', '', SOL)).toBe(`/#a=${SOL}`);
    expect(urlWithAddress('/', `?a=${EVM}`, SOL)).toBe(`/#a=${SOL}`);
    expect(urlWithAddress('/', '?utm_source=x&a=old', EVM)).toBe(`/?utm_source=x#a=${EVM}`);
  });

  it('leaves no fragment and no ?a= for an empty address', () => {
    expect(urlWithAddress('/', '?a=old', '')).toBe('/');
    expect(urlWithAddress('/', '?ref=1', '')).toBe('/?ref=1');
  });

  it('reads the fragment first, then an older ?a=', () => {
    expect(addressFromUrl('', `#a=${SOL}`)).toBe(SOL);
    expect(addressFromUrl(`?a=${EVM}`, `#a=${SOL}`)).toBe(SOL);
    expect(addressFromUrl(`?a=${EVM}`, '')).toBe(EVM);
    expect(addressFromUrl(`?a=${EVM}`, '#main')).toBe(EVM);
    expect(addressFromUrl('', '#main')).toBe('');
    expect(addressFromUrl('', '')).toBe('');
  });

  it('round-trips any address it writes', () => {
    for (const a of [SOL, EVM, 'not an address & more=1']) {
      const url = new URL(urlWithAddress('/', '?x=1', a), 'https://qanary.xyz');
      expect(addressFromUrl(url.search, url.hash)).toBe(a);
      expect(url.searchParams.has('a')).toBe(false);
    }
  });

  it('knows which fragments hold an address', () => {
    expect(hasAddress(addressHash(SOL))).toBe(true);
    expect(hasAddress(`a=${SOL}`)).toBe(true);
    expect(hasAddress('#main')).toBe(false);
    expect(hasAddress('#vault')).toBe(false);
    expect(hasAddress('')).toBe(false);
    expect(hasAddress('#a=')).toBe(false);
    expect(hasAddress('#a')).toBe(false);
  });

  it('scans on a fragment change only when it brings a new address', () => {
    expect(addressOnHashChange('', `#a=${SOL}`, '')).toBe(SOL);
    expect(addressOnHashChange('', `#a=${EVM}`, SOL)).toBe(EVM);
    expect(addressOnHashChange('', `#a=${SOL}`, SOL)).toBe('');
    expect(addressOnHashChange('', '#main', SOL)).toBe('');
    expect(addressOnHashChange('', '', SOL)).toBe('');
    expect(addressOnHashChange('', '#a=', SOL)).toBe('');
  });
});

describe('opening the scanner page', () => {
  it('scans the address a link on another page, a page load or the history brings', () => {
    expect(onScannerOpen('', `#a=${SOL}`, '', false)).toEqual({ scan: SOL });
    // An earlier scan must not put its own address back over the new one.
    expect(onScannerOpen('', `#a=${SOL}`, EVM, true)).toEqual({ scan: SOL });
    expect(onScannerOpen('?ref=x', addressHash(EVM), SOL, true)).toEqual({ scan: EVM });
  });

  it('scans nothing again when the page still holds the result, and puts its address back into the URL', () => {
    expect(onScannerOpen('', `#a=${SOL}`, SOL, true)).toEqual({ restore: SOL });
    expect(onScannerOpen('', '', SOL, true)).toEqual({ restore: SOL });
  });

  it('scans the same address again when the page does not hold its result: the last read failed, or an invalid entry replaced it', () => {
    expect(onScannerOpen('', `#a=${SOL}`, SOL, false)).toEqual({ scan: SOL });
    // Without an address in the URL there is nothing a link asks for.
    expect(onScannerOpen('', '', SOL, false)).toEqual({ restore: SOL });
  });

  it('does nothing without an address', () => {
    expect(onScannerOpen('', '', '', false)).toBeNull();
    expect(onScannerOpen('', '#main', '', false)).toBeNull();
  });

  it('App holds the last address from the start of its scan until that scan fails or an invalid entry replaces it', () => {
    const scan = appSource.replace(/\r\n/g, '\n').match(/const scan = useCallback\(([\s\S]*?)\n {2}\}, \[\]\);/)![1];
    const [invalid, rest] = scan.split("setError('invalid');");
    expect(invalid.match(/holdsLast\.current = \w+/g)).toEqual(['holdsLast.current = false']);
    const [running, failed] = rest.split('} catch {');
    expect(running.match(/holdsLast\.current = \w+/g)).toEqual(['holdsLast.current = true']);
    expect(failed).toMatch(/if \(id === latestScan\.current\) \{\n\s+holdsLast\.current = false;\n\s+setError\('networkError'\);/);
  });

  it('runs in App whenever the route becomes the scanner page, and nothing else writes the last address back', () => {
    const src = appSource.replace(/\r\n/g, '\n');
    const effect = src.match(/useLayoutEffect\(\(\) => \{\n {4}if \(route !== 'home'\) return;\n([\s\S]*?)\n {2}\}, \[route, scan\]\);/)?.[1];
    expect(effect).toContain('onScannerOpen(window.location.search, window.location.hash, lastScanned.current, holdsLast.current)');
    expect(effect).toContain('void scan(open.scan)');
    expect(effect).toContain('writeQuery(open.restore)');
    expect(src).not.toContain('writeQuery(lastScanned.current)');
  });

  it('App shows a report in place of the form: at its top, with the focus on its title, also when the page is opened again', () => {
    const src = appSource.replace(/\r\n/g, '\n');
    const opened = src.match(/if \(showSection\(window\.location\.hash\) \|\| firstLoad\) return;\n([\s\S]*?)\n {2}\}, \[route, slug, path\]\);/)?.[1];
    expect(opened).toMatch(/toTop\(\);\n\s+const heading = \(route === 'home' && document\.getElementById\(REPORT_TITLE\)\) \|\| document\.getElementById\(PAGE_META\[route\]\.heading\);/);
    const done = src.match(/useLayoutEffect\(\(\) => \{\n {4}if \(!result [^\n]+\n([\s\S]*?)\n {2}\}, \[result\]\);/)?.[1];
    expect(done).toContain('toTop();');
    expect(done).toContain('document.getElementById(REPORT_TITLE)?.focus({ preventScroll: true });');
    expect(src).toContain('<div hidden={result !== null}>');
  });

  it('App makes a scan a step in the history and closes the report when Back takes its address away', () => {
    const src = appSource.replace(/\r\n/g, '\n');
    expect(src.match(/writeQuery\([^)\n]*, true\)/g)).toEqual(['writeQuery(detected.value, true)', "writeQuery('', true)"]);
    expect(src).toMatch(/if \(next\) void scan\(next\);\n\s+else if \(!window\.location\.hash\) reset\(\);/);
  });
});

describe('normalizedUrl', () => {
  it("moves an older link's ?a= into the fragment on the scanner page", () => {
    expect(normalizedUrl('/', `?a=${SOL}`, '')).toBe(`/#a=${SOL}`);
    expect(normalizedUrl('/', `?ref=x&a=${SOL}`, '')).toBe(`/?ref=x#a=${SOL}`);
    expect(normalizedUrl('/index.html', `?a=${SOL}`, '')).toBe(`/#a=${SOL}`);
  });

  it('keeps a fragment address over an older ?a=', () => {
    expect(normalizedUrl('/', `?a=${EVM}`, `#a=${SOL}`)).toBe(`/#a=${SOL}`);
  });

  it('treats an empty fragment a= as no address, so an older ?a= still moves in', () => {
    expect(normalizedUrl('/', `?a=${SOL}`, '#a=')).toBe(`/#a=${SOL}`);
    expect(normalizedUrl('/', `?a=${SOL}`, '#a')).toBe(`/#a=${SOL}`);
  });

  it('leaves a current scan link as it is', () => {
    expect(normalizedUrl('/', '', `#a=${SOL}`)).toBe(`/#a=${SOL}`);
    expect(normalizedUrl('/', '', '')).toBe('/');
  });

  it('drops the scanned address from other pages, in either place', () => {
    expect(normalizedUrl('/vault', `?a=${SOL}`, '')).toBe('/vault');
    expect(normalizedUrl('/bounty', '', `#a=${SOL}`)).toBe('/bounty');
    expect(normalizedUrl('/how/', '?ref=x', `#a=${SOL}`)).toBe('/how?ref=x');
  });

  it('still turns old section links into pages', () => {
    expect(normalizedUrl('/', '', '#vault')).toBe('/vault');
    expect(normalizedUrl('/', `?a=${SOL}`, '#bounty')).toBe('/bounty');
    expect(normalizedUrl('/', '', '#scan')).toBe('/');
  });

  it('keeps other fragments on other pages', () => {
    expect(normalizedUrl('/how', '', '#main')).toBe('/how#main');
  });
});
