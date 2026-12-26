// The RSS feed of Qanary Weekly against the issues, the page's own words and the head of index.html. This file is .mjs so
// that tsc needs no Node types. That the build writes the feed is checked with the other files of the build, in
// pageCards.test.mjs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import vercel from '../vercel.json' with { type: 'json' };
import { t } from './copy.ts';
import history from './data/history.json' with { type: 'json' };
import weekly from './data/weekly.json' with { type: 'json' };
import { feed, FEED_PATH, FEED_TITLE } from './feed.ts';
import { longDate } from './lib/format.ts';
import { issuePath, parsePlace, pathOf } from './lib/router.tsx';
import { PAGE_CARDS } from './pageCards.ts';
import { riskWordingHits } from './riskWording.ts';

const FEED = feed();
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
const field = (xml, tag) => unescape(xml.match(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`))?.[1] ?? '');
const items = (xml) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
const ITEMS = items(FEED);

/** Throws on a tag that is not closed in order, and on a & or < that is not escaped. */
function checkXml(xml) {
  const open = [];
  const text = xml.replace(/^<\?xml [^>]*\?>/, '').replace(/<(\/?)([\w:]+)((?: [\w:]+="[^"<]*")*)( ?\/)?>/g, (_, close, tag, _attrs, single) => {
    if (close) expect(open.pop()).toBe(tag);
    else if (!single) open.push(tag);
    return '';
  });
  expect(open).toEqual([]);
  expect(text).not.toContain('<');
  expect(xml.replace(/&(?:amp|lt|gt|quot);/g, '')).not.toContain('&');
}

describe('the feed of Qanary Weekly', () => {
  it('is XML whose tags close in order', () => checkXml(FEED));

  it('has every issue once, in the order of weekly.json, under its own address, title and day', () => {
    expect(ITEMS.map((x) => field(x, 'link'))).toEqual(weekly.issues.map((i) => `https://qanary.xyz/weekly/${i.slug}`));
    for (const [n, issue] of weekly.issues.entries()) {
      expect(pathOf(parsePlace(issuePath(issue.slug)))).toBe(`/weekly/${issue.slug}`);
      expect(field(ITEMS[n], 'guid')).toBe(field(ITEMS[n], 'link'));
      expect(field(ITEMS[n], 'title')).toBe(t('weeklyIssueTitle', { n: issue.number, date: longDate(issue.slug) }));
      expect(field(ITEMS[n], 'pubDate')).toMatch(/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} 00:00:00 GMT$/);
      expect(new Date(field(ITEMS[n], 'pubDate')).toISOString().slice(0, 10)).toBe(issue.slug);
    }
    expect(field(FEED, 'lastBuildDate')).toBe(field(ITEMS[0], 'pubDate'));
  });

  it('gives the counts and the notice of the page, and every news entry with its source', () => {
    for (const [n, issue] of weekly.issues.entries()) {
      const period = history.periods.find((p) => p.to === issue.period_to);
      const html = field(ITEMS[n], 'description');
      checkXml(html);
      const facts = [
        `${period.redeployed.length} ${t('weeklyRedeployed', { n: period.programs_compared })}`,
        `${period.authorities.length} ${t('weeklyAuthorities')}`,
        `${period.multisigs.filter((m) => m.signers_changed).length} ${t('weeklySigners', { n: period.multisigs_compared })}`,
      ];
      expect(html).toContain(`<ul>${facts.map((f) => `<li>${f}</li>`).join('')}</ul>`);
      const notice = html.match(/<\/ul><p>([^<]*)<\/p>/)[1];
      expect(t('weeklyNotice').startsWith(notice)).toBe(true);
      const sub = t('weeklySub', { protocols: period.protocols, from: longDate(period.from), to: longDate(period.to) });
      expect(sub.startsWith(unescape(html.match(/^<p>([^<]*)\.<\/p>/)[1]))).toBe(true);
      expect(html.includes(t('weeklyQuantumTitle'))).toBe(issue.news.length > 0);
      for (const x of issue.news) expect(unescape(html)).toContain(`${longDate(x.date)}: ${x.text} <a href="${x.url}">`);
    }
  });

  it('rates nothing, and says of itself what the card of the page says', () => {
    expect(riskWordingHits(unescape(unescape(FEED)))).toEqual([]);
    expect(field(FEED, 'title')).toBe(t('weeklyName'));
    expect(field(FEED, 'description')).toBe(PAGE_CARDS.find((c) => c.path === '/weekly').description);
  });

  it('escapes the text and the address of a news entry, and leaves the news out when there is none', () => {
    const [issue] = weekly.issues;
    const news = [{ date: issue.slug, text: 'A "quote" & <tag>', url: 'https://www.example.com/?a=1&b=2' }];
    const xml = feed([{ ...issue, news }]);
    checkXml(xml);
    const html = field(items(xml)[0], 'description');
    checkXml(html);
    expect(html).toContain('A &quot;quote&quot; &amp; &lt;tag&gt; <a href="https://www.example.com/?a=1&amp;b=2">example.com</a>');
    expect(field(items(feed([{ ...issue, news: [] }]))[0], 'description')).not.toContain(t('weeklyQuantumTitle'));
  });

  it('refuses an issue whose period is not in the history', () => expect(() => feed([{ ...weekly.issues[0], period_to: 'x' }])).toThrow('history.json does not have'));

  it('is named in the head of every page, for feed readers, at an address no rewrite of its own takes', () => {
    const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(index).toContain(`<link rel="alternate" type="application/rss+xml" title="${FEED_TITLE}" href="${FEED_PATH}" />`);
    expect(vercel.rewrites.filter((r) => r.source.startsWith(FEED_PATH))).toEqual([]);
  });
});
