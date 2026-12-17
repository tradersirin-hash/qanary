import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KEYS, t } from '../copy';
import { CHECKED, HARDWARE, ODDS, OTHER_CHAINS, RECORD, SOLANA_STATUS } from '../data/qday';
import { longDate } from '../lib/format';
import { textOf } from '../testText';
import { PqStatus, QdayPage } from './PqStatus';

const ALL = [...SOLANA_STATUS, ...OTHER_CHAINS, ...HARDWARE];
const html = renderToStaticMarkup(<PqStatus />);
// The page's own keys. pqHint is the vault's signing hint ("post-quantum signature"), not part of this page. The mig keys
// take their figures from data/pq.json, so their slots are filled in PqChain.test.tsx.
const PQ_KEYS = KEYS.filter((k) => (/^(pq|qday|mig)[A-Z]/.test(k) && k !== 'pqHint') || k === 'pageTitleQday' || k === 'navQday');
const VARS = { bits: RECORD.bits, target: RECORD.targetBits, value: ODDS.value, date: longDate(CHECKED) };

describe('Solana post-quantum migration status (/qday)', () => {
  it('cites only the dated sources the page is built on', () =>
    expect(ALL.map((e) => e.url)).toEqual([
      'https://solana.com/news/solana-accelerates-post-quantum-roadmap-to-february-including-consensus',
      'https://github.com/solana-program/pq-key-registry',
      'https://github.com/solana-foundation/solana-improvement-documents/pull/772',
      'https://x.com/SimkinStepan/status/2132535269802811651',
      'https://solana.com/news/post-quantum-update-december-14',
      'https://solana.com/news/announcing-solanas-post-quantum-working-group',
      'https://github.com/solana-foundation/solana-improvement-documents/pull/759',
      'https://altitude.xyz/blog/asset-defense-framework',
      'https://solana.com/news/solana-is-going-post-quantum',
      'https://solana.com/news/solana-is-going-post-quantum',
      'https://www.anza.xyz/blog/solanas-post-quantum-path-in-the-ai-era',
      'https://github.com/solana-foundation/solana-improvement-documents/pull/461',
      'https://www.coindesk.com/tech/2026/04/27/solana-developers-outline-plan-to-protect-network-from-quantum-threats',
      'https://www.anza.xyz/blog/securing-solana-against-a-powerful-quantum-adversary',
      'https://ethereum.org/roadmap/security/quantum-resistance/',
      'https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki',
      'https://algorand.co/blog/post-quantum-security-frequently-asked-questions',
      'https://thequantuminsider.com/2026/04/24/project-eleven-q-day-prize-quantum-ecc-attack/',
      'https://globalriskinstitute.org/publication/quantum-threat-timeline-report-2025b/',
    ]));

  it('dates every entry, newest first in each group', () => {
    for (const group of [SOLANA_STATUS, OTHER_CHAINS, HARDWARE]) {
      for (const e of group) expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(group.map((e) => e.date)).toEqual([...group.map((e) => e.date)].sort().reverse());
    }
  });

  it('shows each entry with its date, text and source host', () => {
    const text = textOf(html);
    for (const e of ALL) {
      expect(text).toContain(e.date);
      expect(text).toContain(t(e.text, VARS));
      expect(text).toContain(new URL(e.url).hostname.replace(/^www\./, ''));
    }
  });

  it('makes no prediction, uses no alarm words and names no incident', () => {
    expect(PQ_KEYS.length).toBeGreaterThan(15);
    for (const key of PQ_KEYS) {
      const s = t(key, VARS);
      expect(s, key).not.toMatch(/\bwill\b|\bsoon\b|imminent|countdown|clock|deadline|doom|panic|catastroph|alarming|race against|too late|urgent/i);
      expect(s, key).not.toMatch(/unverified|unconfirmed|reportedly|rumou?r|allegedly/i);
      expect(s, key).not.toMatch(/Q-Day(?! Prize)/);
      expect(s, key).not.toMatch(/exploit|hack|drain|stolen|theft/i);
      if (!key.startsWith('mig')) expect(s, key).not.toMatch(/\{\w+\}/);
    }
  });

  it('says the day of the last check, and dates SIMD-0759 and SIMD-0772 by their opening', () => {
    expect(textOf(renderToStaticMarkup(<QdayPage />))).toContain(`Last checked ${longDate(CHECKED)}.`);
    for (const e of ALL) expect(e.date <= CHECKED, e.text).toBe(true);
    expect(SOLANA_STATUS.find((e) => e.text === 'pqSimd759')!.date).toBe('2026-12-08');
    expect(SOLANA_STATUS.find((e) => e.text === 'pqSimd772')!.date).toBe('2026-12-16');
    for (const key of ['pqSimd759', 'pqSimd772'] as const) expect(t(key)).toContain('opened on this date');
  });

  it('gives the February target as the current one and the March target as the one before it', () => {
    expect(t('pqTimeline')).toContain('moves from March to February 2027');
    for (const key of ['pqUpdateDecember', 'pqRecoveryKeys'] as const) expect(t(key), key).toMatch(/at the time.*31 March 2027/);
    for (const key of KEYS.filter((k) => /March 2027/.test(t(k)))) expect(['pqUpdateDecember', 'pqRecoveryKeys'], key).toContain(key);
  });

  it('gives both cases of the ownership proof and what its source leaves open, and never hints that Qanary is in the working group', () => {
    expect(t('pqSeedProof')).toMatch(/whose keys come from a seed could still prove ownership .* Keys imported without a seed get a separate path.* does not say how the network would use such a proof\./);
    expect(t('pqSeedProof')).not.toMatch(/seed phrase|regist/i);
    for (const key of PQ_KEYS.filter((k) => /working group/i.test(t(k)))) expect(t(key), key).not.toMatch(/Qanary|\bwe\b|\bour\b/i);
  });

  it('claims no more than its sources: BIP-360 is a proposal, not the only one, and 28–49% is the estimate of one survey', () => {
    expect(t('pqBitcoin')).toBe('Bitcoin: BIP-360, a post-quantum proposal, is still a draft, at version 0.13.0.');
    expect(t('pqOdds', VARS)).toBe(
      '28–49%: the chance of a cryptographically relevant quantum computer within 10 years, according to a Global Risk Institute expert survey.',
    );
  });

  it('keeps what is read from the chain and what a source states in two parts, the read one at the top', () => {
    const page = renderToStaticMarkup(<QdayPage />);
    const [chain, sources] = ['qday-chain', 'qday-sources'].map((id) => page.indexOf(`<section id="${id}"`));
    expect(chain).toBeGreaterThan(0);
    expect(sources).toBeGreaterThan(chain);
    expect(page.indexOf(html)).toBeGreaterThan(sources);
    // The dashboard above them repeats the read in four panels.
    expect(page.slice(0, chain).match(/<h2 /g)).toHaveLength(4);
    expect(page.slice(chain).match(/<h2 /g)).toHaveLength(2);
  });

  it('keeps the record and the odds that the home strip shows', () => {
    expect(RECORD).toMatchObject({ bits: 15, targetBits: 256 });
    expect(ODDS.value).toBe('28–49%');
  });
});
