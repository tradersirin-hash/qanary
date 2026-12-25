import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t, type Key } from '../copy';
import { ATLAS } from '../data/atlas';
import { TRACKER } from '../data/keys';
import { longDate } from '../lib/format';
import { textOf } from '../testText';
import { Roadmap } from './Roadmap';

const html = renderToStaticMarkup(<Roadmap />);
const text = textOf(html);

describe('Roadmap page', () => {
  it('shows the plan: Scan, the Atlas, the key tracker, the census, Watch, the canary and the vault, with their default phases', () => {
    for (const k of [
      'roadScanTitle', 'roadScanBody', 'roadCensusTitle', 'roadCensusBody', 'roadWatchTitle', 'roadWatchBody', 'roadCanaryTitle', 'roadCanaryBody',
      'roadVaultTitle', 'roadVaultBody', 'phaseLive', 'phaseBeta', 'phaseDevnet', 'phasePaused',
    ] as Key[]) expect(text, k).toContain(t(k));
    const phases = [...html.matchAll(/<li class="flex">(.*?)<\/li>/g)].map(([, card]) => textOf(card.replace(/<h2.*/, '')));
    expect(phases).toEqual(['01Live', '02Live', '03Live', '04Live', '05Closed beta', '06Devnet', '07Paused']);
  });

  it('has an entry for the Atlas, with its count and day from the data, that names the migration page as the header does', () => {
    const card = textOf(html.match(/<h2[^>]*>Qanary Atlas<\/h2><p[^>]*>(.*?)<\/p>/)![1]);
    expect(card).toBe(t('roadAtlasBody', { protocols: ATLAS.totals.protocols, date: longDate(ATLAS.read_at) }));
    expect(card).toContain(`Names ${ATLAS.totals.protocols} large DeFi protocols`);
    expect(card).toContain('and rates none of them.');
    expect(card).toContain(`read from the chain on ${longDate(ATLAS.read_at)}.`);
    expect(card).toContain(`the ${t('navQday')} page`);
    expect(t('roadAtlasBody')).not.toMatch(/\d/);
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it('has an entry for the key tracker, with its count and day from the data', () => {
    expect(text).toContain(t('roadKeysBody', { programs: TRACKER.totals.programs.total, date: longDate(TRACKER.read_at) }));
    expect(t('roadKeysBody')).not.toMatch(/\d/);
  });

  // The first point says that no post-quantum account program was accepted. Once one is on the list, it needs another sentence.
  it('says what is in progress, and that no post-quantum account program is on the reviewed list while that holds', () => {
    for (const k of ['roadWorkTitle', 'roadWorkReview', 'roadWorkWeekly', 'roadWorkCensus', 'roadWorkBadge'] as Key[]) expect(text, k).toContain(t(k));
    expect(TRACKER.reviewed_programs).toEqual([]);
  });

  it('shows Funding and independence with the token note', () => {
    for (const k of ['fundingTitle', 'fundingFree', 'fundingPrizes', 'fundingGrants', 'fundingNoPaid', 'fundingAggregates', 'fundingTokenTitle', 'tokenNote'] as Key[]) {
      expect(text, k).toContain(t(k));
    }
  });

  it('sells nothing and shows no price, mint or date beyond release 1.1', () => {
    expect(text).not.toMatch(/Pricing|Subscription|Usage-based|Fixed fee|advisory fee|Qanary API|Vault Pro|Coming soon|After audit/i);
    expect(text).not.toMatch(/\b20(2[7-9]|[3-9]\d)\b/);
    expect(html).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,44}/);
  });
});
