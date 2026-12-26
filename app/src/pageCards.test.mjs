// The link cards of single pages: their words and figures against the page and its data, the committed PNG against both, the
// HTML the build writes for them, and the rewrites that serve it. This file is .mjs so that tsc needs no Node types.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import { imageHtml, pngInfo, withText } from '../scripts/og-card.mjs';
import vercel from '../vercel.json' with { type: 'json' };
import { t } from './copy.ts';
import atlas from './data/atlas.json' with { type: 'json' };
import weekly from './data/weekly.json' with { type: 'json' };
import { feed } from './feed.ts';
import { parsePlace, PATHS, pathOf } from './lib/router.tsx';
import { ATLAS_IMAGE, CARD_SIZE, cardFile, cardHtml, PAGE_CARDS, SITE_PATHS } from './pageCards.ts';
import { pageTitle } from './pages.ts';
import { riskWordingHits } from './riskWording.ts';

const file = (path) => new URL(path, import.meta.url);
const INDEX = readFileSync(file('../index.html'), 'utf8');
const ATLAS = PAGE_CARDS.find((c) => c.path === '/atlas');
const { protocols, protocols_using_another_teams_program: onAnother } = atlas.totals;

/** The content of every named meta tag, the title and the canonical link. */
function headTags(html) {
  const head = html.slice(0, html.indexOf('</head>'));
  const tags = [...head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]);
  expect(new Set(tags.map(([key]) => key)).size).toBe(tags.length);
  return { ...Object.fromEntries(tags), title: head.match(/<title>([^<]*)<\/title>/)?.[1], canonical: head.match(/<link rel="canonical" href="([^"]*)"/)?.[1] };
}

it('every protocol, every issue and the pages people are sent to have a card, each path once', () => {
  const paths = [...atlas.protocols.map((p) => `/protocol/${p.slug}`), ...weekly.issues.map((i) => `/weekly/${i.slug}`), '/atlas', '/keys', '/weekly', '/watch', '/qday', '/readiness', '/developers'];
  expect(PAGE_CARDS.map((c) => c.path).sort()).toEqual(paths.sort());
  // /weekly and its newest issue share an image; nothing else does.
  expect(new Set(PAGE_CARDS.map((c) => c.image)).size).toBe(PAGE_CARDS.length - 1);
});

it('the sitemap lists every page of the site once, and robots.txt names it', () => {
  const paths = [...Object.values(PATHS), ...PAGE_CARDS.map((c) => c.path)];
  expect([...SITE_PATHS].sort()).toEqual([...new Set(paths)].sort());
  expect(readFileSync(file('../public/robots.txt'), 'utf8')).toMatch(/^User-agent: \*\r?\nAllow: \/\r?\n\r?\nSitemap: https:\/\/qanary\.xyz\/sitemap\.xml\r?\n$/);
});

describe.each(PAGE_CARDS)('the link card of $path', (card) => {
  it('is for a page of the site, under its one path', () => expect(pathOf(parsePlace(card.path))).toBe(card.path));

  it('has the title App gives the page', () => expect(card.title).toBe(pageTitle(parsePlace(card.path))));

  it('has a short description, and words that rate nothing', () => {
    expect(card.description.length).toBeLessThanOrEqual(150);
    for (const text of [card.title, card.description, card.alt]) {
      expect(riskWordingHits(text)).toEqual([]);
      expect(text).not.toMatch(/\u2014|undefined|NaN/);
    }
  });

  it('has a PNG of the size the tags state, drawn from the words and figures of its alt text', () => {
    const png = pngInfo(readFileSync(file(`../public/${card.image}`)));
    expect({ width: png.width, height: png.height }).toEqual(CARD_SIZE);
    // When this fails after the data changed: node scripts/og-card.mjs (docs/atlas.md, "How to rerun it").
    expect(png.text.Description).toBe(card.alt);
  });

  it('is served at the path of its page: as the file Vercel looks up before a rewrite, or by a rewrite of its own', () => {
    const { path } = card;
    if (path !== PATHS.atlas) {
      expect(cardFile(card)).toBe(`${path.slice(1)}/index.html`);
      expect(vercel.rewrites.some((r) => r.source !== '/((?!assets/|api/).*)' && r.source.startsWith(path))).toBe(false);
      return;
    }
    expect(cardFile(card)).toBe(`${path.slice(1)}.html`);
    for (const source of [path, `${path}/`]) {
      expect(vercel.rewrites.find((r) => new RegExp(`^${r.source}$`).test(source)), source).toEqual({ source, destination: `/${cardFile(card)}` });
    }
    // With cleanUrls, a destination must not carry the file extension.
    expect(vercel).not.toHaveProperty('cleanUrls');
  });

  it('sets every tag of index.html that describes a page, and leaves the others', () => {
    const before = headTags(INDEX);
    const url = `https://qanary.xyz${card.path}`;
    const image = `https://qanary.xyz/${card.image}`;
    expect(headTags(cardHtml(INDEX, card))).toEqual({
      ...before,
      title: card.title,
      description: card.description,
      canonical: url,
      'og:url': url,
      'og:title': card.title,
      'og:description': card.description,
      'og:image': image,
      'og:image:width': '1200',
      'og:image:height': '630',
      'og:image:alt': card.alt,
      'twitter:title': card.title,
      'twitter:description': card.description,
      'twitter:image': image,
      'twitter:image:alt': card.alt,
    });
    expect(Object.keys(before).filter((key) => /^(og|twitter):/.test(key)).sort()).toEqual(
      ['og:description', 'og:image', 'og:image:alt', 'og:image:height', 'og:image:width', 'og:site_name', 'og:title', 'og:type', 'twitter:card', 'twitter:description', 'twitter:image', 'twitter:image:alt', 'twitter:title'],
    );
  });
});

describe('the Atlas card', () => {
  it('takes its figure from the totals of atlas.json', () => {
    const figure = `${onAnother} of ${protocols}`;
    expect(ATLAS_IMAGE.figure).toBe(figure);
    expect(ATLAS.description.startsWith(`${figure} large DeFi protocols on Solana rely on a program that another team runs.`)).toBe(true);
    expect(ATLAS.alt).toBe(`Qanary Atlas: ${figure} large DeFi protocols on Solana rely on a program that another team runs. qanary.xyz/atlas`);
  });

  it('says what the page says under the same figure', () => expect(ATLAS_IMAGE.line.endsWith(t('atlasFootAnother'))).toBe(true));

  it('names no protocol', () => {
    for (const { name } of atlas.protocols) expect(`${ATLAS.title} ${ATLAS.description} ${ATLAS.alt}`, name).not.toContain(name);
  });

  it('draws the words of its alt text, in that order', () => {
    const html = imageHtml(ATLAS_IMAGE, '<svg></svg>');
    const shown = html.slice(html.indexOf('<header>')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    expect(shown).toBe(`${ATLAS_IMAGE.name} ${ATLAS_IMAGE.url} ${ATLAS_IMAGE.figure} ${ATLAS_IMAGE.line}`);
  });
});

describe('cardHtml', () => {
  it('escapes a value for its attribute', () => {
    const html = cardHtml(INDEX, { ...ATLAS, description: `A "quote" & <tag> that's $1` });
    expect(headTags(html)['og:description']).toBe("A &quot;quote&quot; &amp; &lt;tag&gt; that's $1");
  });

  it('fails when a tag to replace is missing, there twice or written in another way', () => {
    const line = (key) => INDEX.split('\n').find((l) => l.includes(`"${key}"`));
    for (const key of ['description', 'og:title', 'og:description', 'og:image', 'og:image:width', 'og:image:height', 'og:image:alt', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt']) {
      expect(() => cardHtml(INDEX.replace(line(key), ''), ATLAS), key).toThrow(`0 ${key} tags`);
      expect(() => cardHtml(INDEX.replace(line(key), (l) => `${l}\n${l}`), ATLAS), key).toThrow(`2 ${key} tags`);
      expect(() => cardHtml(INDEX.replace(line(key), (l) => l.replace('content=', "data-x='' content=")), ATLAS), key).toThrow(`0 ${key} tags`);
    }
    expect(() => cardHtml(INDEX.replace(/<title>.*<\/title>/, ''), ATLAS)).toThrow('0 title tags');
    expect(() => cardHtml(INDEX.replace('</head>', ''), ATLAS)).toThrow('</head>');
    expect(() => cardHtml(INDEX.replace('</head>', '<link rel="canonical" href="https://qanary.xyz/" /></head>'), ATLAS)).toThrow('canonical');
  });
});

describe('the build', () => {
  it('writes the file of every card from the finished index.html, with the same scripts, styles and body', { timeout: 120_000 }, async () => {
    const { output } = await build({ root: fileURLToPath(file('..')), logLevel: 'silent', build: { write: false } });
    const source = (name) => String(output.find((o) => o.fileName === name)?.source);
    const index = source('index.html');
    expect(index).toMatch(/<script type="module" crossorigin src="\/assets\/index-[\w-]+\.js">/);
    expect(index).not.toContain('%QANARY_');
    expect(headTags(index)).toMatchObject({ canonical: undefined, 'og:image': 'https://qanary.xyz/og.png' });
    expect(output.filter((o) => o.fileName.endsWith('.html')).map((o) => o.fileName).sort()).toEqual(['index.html', ...PAGE_CARDS.map(cardFile)].sort());
    for (const card of PAGE_CARDS) expect(source(cardFile(card))).toBe(cardHtml(index, card));
    expect(source('feed.xml')).toBe(feed());
    expect([...source('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])).toEqual(SITE_PATHS.map((path) => `https://qanary.xyz${path}`));
  });
});

describe('the PNG text of og-card.mjs', () => {
  const png = readFileSync(file('../public/og.png'));

  it('is read back as it was written, and the image data stays the same', () => {
    const out = withText(png, 'Description', 'Two words · 3 of 4');
    expect(pngInfo(out)).toEqual({ width: 1200, height: 630, text: { Description: 'Two words · 3 of 4' } });
    expect(pngInfo(png).text).toEqual({});
    const added = out.length - png.length;
    expect(out.subarray(33 + added).equals(png.subarray(33))).toBe(true);
  });

  it('refuses a character that a tEXt chunk cannot hold', () => expect(() => withText(png, 'Description', 'an em dash \u2014')).toThrow('cannot hold'));
});
