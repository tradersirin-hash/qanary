import history from './data/history.json' with { type: 'json' };
import weekly from './data/weekly.json' with { type: 'json' };
import { longDate } from './lib/format.ts';
import { SITE_URL } from './lib/links.ts';

// The RSS feed of Qanary Weekly: one entry per issue, newest first, with its counts and its news. The build writes it to
// /feed.xml (vite.config.ts), so an issue that is added to weekly.json is in the feed with the same deploy. The words are
// those of the Weekly page; feed.test.mjs compares them with it.
// No React and no import.meta.env here: vite.config.ts loads this file in Node.

export const FEED_PATH = '/feed.xml';
export const FEED_TITLE = 'Qanary Weekly';

type Issue = (typeof weekly.issues)[number];

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The date form RSS asks for (RFC 822). An issue has a day and no time: it counts from 00:00 UTC of that day. */
const rssDate = (day: string) => new Date(`${day}T00:00:00Z`).toUTCString();

/** What a feed reader shows for an issue, as HTML. */
function body({ number, period_to, news }: Issue): string {
  const period = history.periods.find((p) => p.to === period_to);
  if (!period) throw new Error(`Issue ${number} of Qanary Weekly names a period that history.json does not have: ${period_to}`);
  const signers = period.multisigs.filter((m) => m.signers_changed).length;
  const facts = [
    `${period.redeployed.length} of ${period.programs_compared} programs redeployed`,
    `${period.authorities.length} with a new upgrade authority`,
    `${signers} of ${period.multisigs_compared} multisigs with new or removed signers`,
  ];
  const list = (items: string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  return [
    `<p>What changed between ${longDate(period.from)} and ${longDate(period.to)} on the programs that ${period.protocols} large DeFi protocols on Solana run or rely on.</p>`,
    list(facts),
    '<p>A change is not a security problem by itself. Teams redeploy programs and rotate signers as part of normal work.</p>',
    ...(news.length
      ? ['<p>Quantum migration news</p>', list(news.map((n) => `${longDate(n.date)}: ${escapeXml(n.text)} <a href="${escapeXml(n.url)}">${escapeXml(new URL(n.url).hostname.replace(/^www\./, ''))}</a>`))]
      : []),
  ].join('');
}

function item(issue: Issue): string {
  const url = `${SITE_URL}/weekly/${issue.slug}`;
  return [
    '    <item>',
    `      <title>${escapeXml(`${FEED_TITLE} ${issue.number}, ${longDate(issue.slug)}`)}</title>`,
    `      <link>${url}</link>`,
    `      <guid isPermaLink="true">${url}</guid>`,
    `      <pubDate>${rssDate(issue.slug)}</pubDate>`,
    `      <description>${escapeXml(body(issue))}</description>`,
    '    </item>',
  ].join('\n');
}

/** The feed.xml the build writes: RSS 2.0. */
export const feed = (issues: Issue[] = weekly.issues) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${FEED_TITLE}</title>
    <link>${SITE_URL}/weekly</link>
    <atom:link href="${SITE_URL}${FEED_PATH}" rel="self" type="application/rss+xml" />
    <description>Solana Security Monitor: which programs were redeployed, which upgrade authorities and multisig signers changed, and the quantum migration news.</description>
    <language>en</language>
    <lastBuildDate>${rssDate(issues[0].slug)}</lastBuildDate>
${issues.map(item).join('\n')}
  </channel>
</rss>
`;
