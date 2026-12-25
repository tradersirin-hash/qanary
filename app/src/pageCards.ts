import atlas from './data/atlas.json' with { type: 'json' };
import history from './data/history.json' with { type: 'json' };
import weekly from './data/weekly.json' with { type: 'json' };
import { longDate } from './lib/format.ts';
import { SITE_URL } from './lib/links.ts';

// The link cards (Open Graph and X) of the pages that have their own. A link crawler runs no JavaScript, so it never
// sees the title App sets: the build writes one HTML file per entry of PAGE_CARDS, a copy of index.html with that page's
// tags (vite.config.ts). Every other page keeps the card of index.html. Every protocol and every issue of Qanary Weekly has
// one: their files are named <path>/index.html, which Vercel serves at the path before it looks at a rewrite. Only atlas.html
// needs its two rewrites in vercel.json. After a new protocol, issue or figure run scripts/og-card.mjs, which draws the images
// that are missing or out of date; pageCards.test.mjs names them.
// No React and no import.meta.env here: vite.config.ts and scripts/og-card.mjs load this file in Node.

/** The words on an image, which scripts/og-card.mjs draws. */
export type CardImage = { name: string; figure: string; line: string; url: string };

export type PageCard = {
  path: string;
  /** The same text as the document title App gives the page. */
  title: string;
  /** About 150 characters at most; apps cut a longer one. */
  description: string;
  /** A PNG of CARD_SIZE in public/. */
  image: string;
  alt: string;
  words: CardImage;
};

export const CARD_SIZE = { width: 1200, height: 630 };

const { protocols, protocols_using_another_teams_program: onAnother } = atlas.totals;

export const ATLAS_IMAGE: CardImage = {
  name: 'Qanary Atlas',
  figure: `${onAnother} of ${protocols}`,
  line: 'large DeFi protocols on Solana rely on a program that another team runs',
  url: 'qanary.xyz/atlas',
};

const altOf = ({ name, figure, line, url }: CardImage, colon = ':') => `${name}: ${figure}${colon} ${line}. ${url}`;

/** One card per protocol of the Atlas. No figure stands on the image, so it outlives the next read. */
const PROTOCOL_CARDS = atlas.protocols.map(({ name, slug, programs }): PageCard => {
  const words = { name: 'Qanary Atlas', figure: name, line: 'Who can upgrade its programs, who shares them and what changed', url: 'qanary.xyz' };
  const which = programs.length === 1 ? `the program ${name} runs or relies on` : `the ${programs.length} programs ${name} runs or relies on`;
  return {
    path: `/protocol/${slug}`,
    title: `${name}: who can upgrade its programs · Qanary`,
    description: `Who can upgrade ${which}, who shares them and what changed.`,
    image: `og/${slug}.png`,
    alt: altOf(words),
    words,
  };
});

/** One card per issue of Qanary Weekly. /weekly shows the newest issue and has its image. */
const ISSUE_CARDS = weekly.issues.map(({ number, slug, period_to }): PageCard => {
  const period = history.periods.find((p) => p.to === period_to)!;
  const [n, total] = [period.redeployed.length, period.programs_compared];
  const words = {
    name: `Qanary Weekly ${number}`,
    figure: `${n} of ${total}`,
    line: 'programs behind large DeFi protocols on Solana were redeployed',
    url: 'qanary.xyz/weekly',
  };
  return {
    path: `/weekly/${slug}`,
    title: `Qanary Weekly ${number}, ${longDate(slug)} · Qanary`,
    description: 'Solana Security Monitor: which programs were redeployed, which upgrade authorities and multisig signers changed, and the quantum migration news.',
    image: `og/weekly-${slug}.png`,
    alt: altOf(words, ''),
    words,
  };
});

/** The other pages people are sent to. Their images carry no figure, so they outlive the next read. */
const PLAIN_CARDS: PageCard[] = [
  {
    path: '/keys',
    title: 'Post-quantum key tracker · Qanary',
    description: 'Have the keys that can change Solana programs moved to post-quantum signatures? A count read from the chain, program by program.',
    image: 'og/keys.png',
    words: { name: 'Qanary', figure: 'Post-quantum key tracker', line: 'Have the keys that can change Solana programs moved yet? Read from the chain', url: 'qanary.xyz/keys' },
  },
  {
    path: '/watch',
    title: 'Know when control changes · Qanary',
    description: 'A Telegram bot that says when a Solana program is upgraded, its authority moves or its multisig changes. Closed beta: send /request to join.',
    image: 'og/watch.png',
    words: { name: 'Qanary Watch', figure: 'Know when control changes', line: 'A Telegram bot for Solana programs, tokens and multisigs. Closed beta', url: 'qanary.xyz/watch' },
  },
  {
    path: '/qday',
    title: 'Solana PQ migration status · Qanary',
    description: `Which keys can upgrade the programs behind ${protocols} large DeFi protocols on Solana, and the dated plans for post-quantum signatures, each with its source.`,
    image: 'og/qday.png',
    words: { name: 'Qanary', figure: 'Post-quantum migration', line: 'Solana\'s dated plans, and the keys that can upgrade its large DeFi programs', url: 'qanary.xyz/qday' },
  },
  {
    path: '/developers',
    title: 'Build on the Atlas · Qanary',
    description: `Who can upgrade the programs behind ${protocols} Solana protocols, in one public JSON file: a badge, wallet and explorer examples, and the docs.`,
    image: 'og/developers.png',
    words: { name: 'Qanary Developers', figure: 'Build on the Atlas', line: 'A badge for a README, wallet and explorer examples, and one public JSON file', url: 'qanary.xyz/developers' },
  },
  {
    path: '/readiness',
    title: 'Solana quantum readiness, November 2026 · Qanary',
    description: 'Who can change large DeFi programs and tokens on Solana, and with which keys. Read from the chain on 7 November 2026, in counts only.',
    image: 'og/readiness.png',
    words: { name: 'Qanary', figure: 'Quantum readiness', line: 'Who can change large DeFi programs and tokens on Solana, November 2026', url: 'qanary.xyz/readiness' },
  },
].map((card) => ({ ...card, alt: altOf(card.words) }));

export const PAGE_CARDS: PageCard[] = [
  {
    path: '/atlas',
    title: 'Shared control on Solana · Qanary',
    description: `${onAnother} of ${protocols} large DeFi protocols on Solana rely on a program that another team runs. The Atlas shows the shared programs and who can upgrade them.`,
    image: 'og-atlas.png',
    alt: altOf(ATLAS_IMAGE, ''),
    words: ATLAS_IMAGE,
  },
  { ...ISSUE_CARDS[0], path: '/weekly', title: 'Qanary Weekly · Qanary' },
  ...PLAIN_CARDS,
  ...ISSUE_CARDS,
  ...PROTOCOL_CARDS,
];

/** Every page of the site. Those without a card of their own answer with index.html. */
export const SITE_PATHS = ['/', '/how', '/vault', '/bounty', '/roadmap', ...PAGE_CARDS.map((card) => card.path)];

/** The sitemap.xml the build writes, which public/robots.txt names. */
export const sitemap = () =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${SITE_PATHS.map((path) => `  <url><loc>${SITE_URL}${path}</loc></url>\n`).join('')}</urlset>\n`;

/** The file the build writes for a card, beside index.html. */
export const cardFile = ({ path }: PageCard) => (path === '/atlas' ? 'atlas.html' : `${path.slice(1)}/index.html`);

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
  const url = SITE_URL + card.path;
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
