import { describe, expect, it } from 'vitest';
import readme from '../../README.md?raw';
import atlasDoc from '../../docs/atlas.md?raw';
import keysDoc from '../../docs/keys.md?raw';
import pqDoc from '../../docs/pq-migration.md?raw';
import weeklyDoc from '../../docs/weekly.md?raw';
import developersDoc from '../../docs/developers/README.md?raw';
import scanDoc from '../../docs/scan.md?raw';
import submission from '../../docs/SUBMISSION.md?raw';
import watchReadme from '../../watch/README.md?raw';
import { PATHS } from './lib/router';
import { NAV } from './pages';
import { RISK_WORDING, riskWordingHits, tokenFundingHits } from './riskWording';

// The published docs follow the same rule as the site's copy: no risk labels, scores or ratings, and nothing named as
// vulnerable. The census is in aggregates only; the Atlas names protocols and states facts.
const CENSUS = import.meta.glob<string>('../../docs/readiness/*.md', { query: '?raw', import: 'default', eager: true });
const DOCS: [string, string][] = [
  ['README.md', readme],
  ['docs/scan.md', scanDoc],
  ['docs/atlas.md', atlasDoc],
  ['docs/keys.md', keysDoc],
  ['docs/pq-migration.md', pqDoc],
  ['docs/weekly.md', weeklyDoc],
  ['docs/developers/README.md', developersDoc],
  ...Object.entries(CENSUS).map(([p, s]): [string, string] => [p.replace('../../', ''), s]),
];

describe('published docs', () => {
  it('finds every census', () => expect(Object.keys(CENSUS)).toContain('../../docs/readiness/2026-11.md'));

  it.each(DOCS)('%s has no risk label, score, rating or "vulnerable"', (name, text) =>
    expect(riskWordingHits(text).map((h) => `${name} ${h}`)).toEqual([]));

  it('the README and the submission notes offer no paid tier and tie no token to funding', () => {
    for (const [name, text] of [['README.md', readme], ['docs/SUBMISSION.md', submission]]) {
      expect(text, name).not.toMatch(/creator fees?|tops? up the bounty|share of paid revenue|monthly subscription|usage-based|fixed fee|Qanary API|advisory fee|pump\.fun/i);
      // Case-sensitive: the README's "The vault protects the funds it holds" is not the paid tier.
      expect(text, name).not.toMatch(/\bVault Pro\b/);
      expect(text, name).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}pump\b/);
      expect(text, name).toContain('Qanary does not sell a token.');
    }
  });

  it('the README lists every page of the site, in the order of the header', () => {
    const list = readme.match(/one page per part \(([^)]*)\)/)![1];
    expect([...list.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual(NAV.map((n) => PATHS[n.page]));
  });

  it('the README states the Solana Foundation timeline with its date, and the README and docs/scan.md never say Falcon was picked', () => {
    for (const [name, text] of [['README.md', readme], ['docs/scan.md', scanDoc]]) expect(text, name).not.toMatch(/picked Falcon/i);
    expect(readme).toMatch(/The Solana Foundation's timeline \(17 December 2026\) targets post-quantum signatures on mainnet in February 2027/);
  });

  it('the README and docs/scan.md name /qday by its current title, not the old Q-Day page or clock', () => {
    for (const [name, text] of [['README.md', readme], ['docs/scan.md', scanDoc]]) expect(text, name).not.toMatch(/Q-Day (page|clock)/i);
  });

  it('the README calls Watch a closed beta, not open to the public', () => {
    expect(readme).toContain('Qanary Watch (a closed beta, not open to the public)');
    expect(readme).not.toMatch(/not running yet/);
  });

  it('watch/README.md promises no public opening: Watch stays a closed beta', () => {
    expect(watchReadme).not.toMatch(/(?<!\bno )public (opening|launch)[^.]*planned|free while in beta/i);
    expect(watchReadme).toContain('It runs as a closed beta');
    expect(watchReadme).toContain('no public opening is planned');
  });

  it('the submission notes mark every November 2026 change to the October record, added text included', () => {
    const doc = submission.replace(/\r\n/g, '\n');
    const note = doc.split('\n')[2];
    expect(note).toMatch(/removed or replaced/);
    expect(note).toMatch(/a Token section was added/);
    const section = (title: string) => doc.split(/^## /m).find((s) => s.startsWith(`${title}\n`)) ?? '';
    for (const title of ['Business model', 'Next', 'Token']) expect(section(title), title).toMatch(/\*[^*\n]*\b(removed|replaced|added) in November 2026[.:][^*\n]*\*/i);
    expect(section('Demo script (about 2 minutes)')).toMatch(/^4\. \*\*Roadmap\*\* \(15 s\)\. \*Replaced in November 2026\.\*/m);
  });

  it('the README and the submission notes have no sentence that ties a token to funding, in any wording', () => {
    for (const [name, text] of [['README.md', readme], ['docs/SUBMISSION.md', submission]]) expect(tokenFundingHits(text), name).toEqual([]);
  });

  it('the token-funding check catches a token tied to funding, and only that', () => {
    const bad = [
      'Token fees fund the bounty pool.', 'Creator fees pay for an audit.', 'A share of the token revenue tops up the bounty.',
      'The bounty pool is funded by $QANARY fees.', '$QANARY funds the audit.', 'Part of the token supply finances development.',
    ];
    const good = [
      'Qanary does not sell a token. Holding any token that uses the Qanary name, $QANARY included, gives no claim on Qanary, its code or any revenue.',
      'Who can change the 62 programs that hold or move user funds, and who can mint or freeze 22 large Solana tokens.',
      'So far Qanary has been funded by small prizes.', 'The vault protects the funds it holds.', 'Token withdrawals are not supported for mints with a transfer hook.',
      'Your wallet only pays the network fees for the token account.',
    ];
    for (const s of bad) expect(tokenFundingHits(s), s).not.toEqual([]);
    for (const s of good) expect(tokenFundingHits(s), s).toEqual([]);
  });

  it('the checks catch what they are meant to', () => {
    const bad = [
      'Protocol X is at risk.', 'a high-risk program', 'its risk score is 7', 'a quantum readiness score', 'This vault is unsafe.', 'a vulnerable multisig',
      'scored 4 of 10', 'a security rating of B', 'ranked as high', 'an A-grade setup', 'The key is exploitable today.', 'quantum-safe keys',
      'a quantum resistant wallet', 'This vault is quantum-proof.', 'a quantum proof design', 'The riskiest protocols on Solana.', 'a riskier setup',
      'Protocol X is ranked worst.', 'ranked last of 25', 'ranked first', 'We rank protocols by risk.', 'ranking the tokens by exposure',
    ];
    const good = [
      'Scan gives no score and no ranking.', 'Not exploitable today: no quantum computer can derive it yet.',
      'liquid-staking tokens on stake-pool programs, risk curators', 'tokens on the verified list, ranked by on-chain supply',
      'Excluded before ranking: wrapped SOL', 'exactly as safe as that key', 'its upgrade authority', 'does not rate any single protocol or token',
      'There are no USD thresholds and no score.', 'Global Risk Institute survey', 'The mark states a count of keys; it is not a ranking.',
      'Qanary does not make Solana, or any SPL token, quantum-proof.', 'We rank tokens by on-chain supply to pick the set.',
      'protocols ranked by listed Solana TVL',
    ];
    for (const s of bad) expect(RISK_WORDING.some((re) => re.test(s)), s).toBe(true);
    for (const s of good) expect(RISK_WORDING.some((re) => re.test(s)), s).toBe(false);
  });
});
