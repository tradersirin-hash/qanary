import atlas from './data/atlas.json' with { type: 'json' };
import { SITE_URL } from './lib/links.ts';
import type { Page } from './lib/router.tsx';

// The link cards (Open Graph and X) of the pages that have their own. A link crawler runs no JavaScript, so it never
// sees the title App sets: the build writes one HTML file per entry of PAGE_CARDS, a copy of index.html with that page's
// tags (vite.config.ts), and vercel.json serves it at the page's path. Every other page keeps the card of index.html.
// A new card is an entry here, its image in public/ and two rewrites in vercel.json; pageCards.test.mjs names what is missing.
// No React and no import.meta.env here: vite.config.ts and scripts/og-card.mjs load this file in Node.

export type PageCard = {
  page: Page;
  /** The same text as the document title App gives the page. */
  title: string;
  /** About 150 characters at most; apps cut a longer one. */
  description: string;
  /** A PNG of CARD_SIZE in public/. */
  image: string;
  alt: string;
};

export const CARD_SIZE = { width: 1200, height: 630 };

const { protocols, protocols_using_another_teams_program: onAnother } = atlas.totals;

/** The words on public/og-atlas.png, which scripts/og-card.mjs draws. */
export const ATLAS_IMAGE = {
  name: 'Qanary Atlas',
  figure: `${onAnother} of ${protocols}`,
  line: 'large DeFi protocols on Solana rely on a program that another team runs',
  url: 'qanary.xyz/atlas',
};

export const PAGE_CARDS: PageCard[] = [
  {
    page: 'atlas',
    title: 'Shared control on Solana · Qanary',
    description: `${onAnother} of ${protocols} large DeFi protocols on Solana rely on a program that another team runs. The Atlas shows the shared programs and who can upgrade them.`,
    image: 'og-atlas.png',
    alt: `${ATLAS_IMAGE.name}: ${ATLAS_IMAGE.figure} ${ATLAS_IMAGE.line}. ${ATLAS_IMAGE.url}`,
  },
];

/** The file the build writes for a card, beside index.html. */
export const cardFile = (card: PageCard) => `${card.page}.html`;

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Replaces the one match of `pattern`; throws when there is none or more than one, which fails the build. */
function replaceOne(html: string, pattern: RegExp, name: string, value: string): string {
  const found = html.match(new RegExp(pattern, 'g'))?.length ?? 0;
  if (found !== 1) throw new Error(`index.html has ${found} ${name} tags where a page card needs exactly one to replace.`);
  return html.replace(pattern, (_, before: string, after: string) => before + escapeHtml(value) + after);
}

/** The built index.html with a page's own title, description, image, canonical link and og:url. App keeps the title, the
 *  canonical link and og:url up to date when a visitor goes on to another page; the rest is read by crawlers only. */
export function cardHtml(indexHtml: string, card: PageCard): string {
  const url = `${SITE_URL}/${card.page}`;
  const image = `${SITE_URL}/${card.image}`;
  const tags: [attr: 'name' | 'property', key: string, value: string][] = [
    ['name', 'description', card.description],
    ['property', 'og:title', card.title],
    ['property', 'og:description', card.description],
    ['property', 'og:image', image],
    ['property', 'og:image:width', String(CARD_SIZE.width)],
    ['property', 'og:image:height', String(CARD_SIZE.height)],
    ['property', 'og:image:alt', card.alt],
    ['name', 'twitter:title', card.title],
    ['name', 'twitter:description', card.description],
    ['name', 'twitter:image', image],
    ['name', 'twitter:image:alt', card.alt],
  ];
  let html = replaceOne(indexHtml, /(<title>)[^<]*(<\/title>)/, 'title', card.title);
  for (const [attr, key, value] of tags) html = replaceOne(html, new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`), key, value);
  // index.html has neither of these, as it answers for every other path too. This file answers for one page.
  if (/rel="canonical"|property="og:url"/.test(html)) throw new Error('index.html has a canonical link or an og:url of its own, beside the one a page card adds.');
  const [head, body, ...more] = html.split('</head>');
  if (body === undefined || more.length) throw new Error('index.html needs exactly one </head> for a page card.');
  return `${head.trimEnd()}\n    <link rel="canonical" href="${url}" />\n    <meta property="og:url" content="${url}" />\n  </head>${body}`;
}
