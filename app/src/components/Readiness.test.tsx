import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import raw from '../../../docs/readiness/2026-11.md?raw';
import { t } from '../copy';
import { ATLAS } from '../data/atlas';
import { CENSUS, TOKEN_TABLE } from '../data/readiness';
import { REPO_URL } from '../lib/links';
import { PATHS } from '../lib/router';
import { escapeRe, textOf, wordsOf } from '../testText';
import { Readiness } from './Readiness';

const html = renderToStaticMarkup(<Readiness />);
const text = textOf(html);
const doc = raw.replace(/\r\n/g, '\n');
/** The doc's two selection lists ("In alphabetical order: ..."), and each part of a "Name (TICKER)" entry. */
const LISTS = [...doc.matchAll(/In alphabetical order: (.+?)\.$/gm)].map((m) => m[1].split(/, (?![^()]*\))/));
const NAMES = LISTS.flat().flatMap((n) => n.match(/^(.*?)(?: \((.+)\))?$/)!.slice(1).filter((s): s is string => Boolean(s)));

describe('Readiness page', () => {
  it('shows every headline figure, table cell and limit', () => {
    expect(text).toContain(
      t('censusSub', { programs: CENSUS.programs, protocols: CENSUS.protocols, tokens: CENSUS.tokens, readAt: CENSUS.readAt, slot: CENSUS.slot }),
    );
    for (const v of [
      `${CENSUS.upgradeable} of ${CENSUS.programs}`,
      `${CENSUS.protocolsNoTimeLock} of ${CENSUS.protocols}`,
      `${CENSUS.mintAuthority} of ${CENSUS.tokens}`,
      `${CENSUS.singleKeyMint} of ${CENSUS.tokens}`,
      CENSUS.mintAuthorityValue,
      CENSUS.singleKeyMintValue,
      CENSUS.protocolsTvl,
      CENSUS.tokensValue,
    ]) expect(text).toContain(v);
    for (const table of CENSUS.tables) for (const cell of [table.title, ...table.head, ...table.rows.flat()]) expect(text).toContain(cell);
    expect(text).toContain(t('censusContext'));
    expect(text).toContain(t('censusLimitSnapshot', { slot: CENSUS.slot }));
  });

  it('says under the token table how its single-key row and the headline figure fit together', () => {
    const note = t('censusMintNote', { single: CENSUS.singleKeyMint, direct: CENSUS.singleKeyMintDirect, multisig: CENSUS.singleKeyMintMultisig });
    const tables = text.slice(text.indexOf(TOKEN_TABLE));
    expect(text.split(note)).toHaveLength(2);
    expect(tables.indexOf(note)).toBeGreaterThan(0);
    expect(tables.indexOf(note)).toBeLessThan(tables.indexOf(CENSUS.tables[4].title));
  });

  it('says which parts of the private output the Atlas and its data files publish: every field they hold of the November read', () => {
    const published: Record<string, RegExp> = {
      threshold: /approvals/, voters: /approvals/, members: /members/, time_lock_seconds: /time lock/, config_authority_kind: /config authority/, redeployed: /redeployed since/,
    };
    const note = t('censusHashNote');
    const november = [...ATLAS.groups.flatMap((g) => Object.keys(g.before ?? {})), ...ATLAS.programs.flatMap((p) => Object.keys(p.changes ?? {}))];
    for (const field of new Set(november)) if (field !== 'authority') expect(note, field).toMatch(published[field]);
    expect(note).toContain('who could upgrade each program in November 2026');
    // controllers.json has accounts behind authorities that control a token and no listed program.
    expect(note).toContain('the controller accounts behind some token authorities');
  });

  it('links the report and its hash line, and shows the hash', () => {
    expect(text).toContain(CENSUS.sha256);
    if (REPO_URL) {
      expect(html).toContain(`href="${REPO_URL}/blob/main/docs/readiness/2026-11.md"`);
      expect(html).toContain(`href="${REPO_URL}/blob/main/docs/readiness/2026-11.md#reproduce"`);
    }
    // "How we know" opens the How it works page at that section, not at its top.
    expect(html).toContain(`href="${PATHS.how}#how-we-know"`);
  });

  it('parses both selection lists of the doc', () => expect(LISTS.map((l) => l.length)).toEqual([CENSUS.protocols, CENSUS.tokens]));

  it('names no protocol or token of the census', () => {
    const words = wordsOf(html);
    for (const name of NAMES) expect(new RegExp(`(^|[^A-Za-z0-9])${escapeRe(name)}([^A-Za-z0-9]|$)`).test(words), name).toBe(false);
  });

  it('fills every row of the summary grid at every width, so no empty filled cell shows', () => {
    const [, dlClass, inner] = html.match(/<dl class="([^"]+)">(.*?)<\/dl>/s)!;
    const cells = [...inner.matchAll(/<div class="([^"]+)"><dt/g)].map((m) => m[1].split(' '));
    expect(cells).toHaveLength(5);
    // Mobile-first: a class without a prefix applies from 0, then sm: and lg: override it.
    const at = (classes: string[], bp: number, re: RegExp, base: number) => {
      let v = base;
      for (const [i, prefix] of ['', 'sm:', 'lg:'].entries()) {
        if (i > bp) break;
        const hit = classes.find((c) => c.startsWith(prefix) && re.test(c.slice(prefix.length)) && (prefix || !c.includes(':')));
        if (hit) v = Number(hit.match(/(\d+)$/)![1]);
      }
      return v;
    };
    for (const bp of [0, 1, 2]) {
      const cols = at(dlClass.split(' '), bp, /^grid-cols-\d+$/, 1);
      const lastSpan = at(cells.at(-1)!, bp, /^col-span-\d+$/, 1);
      expect(((cells.length - 1) % cols) + lastSpan, `breakpoint ${bp}`).toBe(cols);
    }
  });

  it('gives every column header a name a screen reader can tell apart, while showing the words of the report', () => {
    const tables = [...html.matchAll(/<thead>(.*?)<\/thead>/gs)].map((m) => [...m[1].matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/gs)].map((h) => textOf(h[1])));
    expect(tables).toHaveLength(CENSUS.tables.length);
    for (const heads of tables) expect(new Set(heads).size, heads.join(' | ')).toBe(heads.length);
    // The token table's two "Value" columns: the visible text stays "Value", a hidden qualifier names the side.
    expect(tables[3]).toEqual(['Authority', 'Mint authority: tokens', 'Value (mint authority)', 'Freeze authority: tokens', 'Value (freeze authority)']);
    expect(html).toContain('Value<span class="sr-only"> (mint authority)</span>');
  });

  it('keeps the hidden header qualifiers inside the scroll box of their table, so a phone never scrolls the page sideways', () => {
    // `sr-only` is absolutely positioned: unless the scroll box is its containing block, the qualifier of the last
    // column sits past the box's right edge and widens the page (545 px on a 375 px phone).
    const boxes = [...html.matchAll(/<div role="region"[^>]*class="([^"]+)"[^>]*><table/g)].map((m) => m[1].split(' '));
    expect(boxes).toHaveLength(CENSUS.tables.length);
    for (const classes of boxes) expect(classes, classes.join(' ')).toEqual(expect.arrayContaining(['relative', 'overflow-x-auto']));
  });

  it('shows no address', () => expect(html.replaceAll(CENSUS.sha256, '')).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/));
});
